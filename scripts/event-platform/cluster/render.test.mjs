import assert from 'node:assert/strict'
import test from 'node:test'
import { expandCatalog, loadCatalog, loadTopology, nodeIds, renderCluster } from './render.mjs'

const topology = loadTopology()
const catalog = loadCatalog()
const clusterId = 'MkU3OEVBNTcwNTJENDM2Qk'

function inventoryFor(clusterName) {
  const hosts = {}
  for (const host of topology.clusters.find((c) => c.name === clusterName).hosts) hosts[host.name] = { address: host.name }
  return { clusterId, hosts }
}

function parse(text) {
  return Object.fromEntries(text.trim().split('\n').map((line) => {
    const at = line.indexOf('=')
    return [line.slice(0, at), line.slice(at + 1)]
  }))
}

// 107 topics / 1626 partitions since 2026-12-21: the ERP domains, `warehouse` and `accounting`.
// 110 topics / 1656 partitions since 2026-12-22: the cash desk, `pos`.
// 101 topics / 1566 partitions since 2026-12-13: the `manufacturing` domain, the workshop.
// 98 topics / 1536 partitions since 2026-12-13: the `approvals` domain joined the map.
// 95 topics / 1506 partitions since 2026-11-17: the `procurement` domain joined the map.
// 92 topics / 1476 partitions since 2026-11-10: the `booking` domain joined the
// map when meetings became a tenant module of their own.
test('catalog expands to the 110 governed topics with effective safety configs', () => {
  const topics = expandCatalog(catalog, 'prod')
  assert.equal(topics.length, 110)
  assert.equal(new Set(topics.map((t) => t.name)).size, 110)
  assert.equal(topics.reduce((sum, t) => sum + t.partitions, 0), 1656)
  for (const topic of topics) {
    assert.match(topic.name, /^ld\.prod\./)
    assert.equal(topic.replicationFactor, 3)
    assert.equal(topic.config['min.insync.replicas'], '2')
    assert.equal(topic.config['unclean.leader.election.enable'], 'false')
  }
  const finance = topics.find((t) => t.name === 'ld.prod.finance.events.v1')
  assert.equal(finance.config['retention.ms'], '7776000000')
  assert.throws(() => expandCatalog(catalog, 'Prod'))
})

test('every broker and controller gets mTLS, a deny-by-default authorizer and its site as rack', () => {
  const files = renderCluster({ topology, catalog, clusterName: 'primary', inventory: inventoryFor('primary') })
  const cluster = topology.clusters.find((c) => c.name === 'primary')
  const ids = nodeIds(cluster)
  const voters = parse(files['kafka-p-ctrl-eu/server.properties'])['controller.quorum.voters']
  assert.equal(voters, 'kafka-p-ctrl-eu:9093'.replace(/^/, '1@') + ',2@kafka-p-ctrl-uk:9093,3@kafka-p-ctrl-gra:9093')

  for (const host of cluster.hosts.filter((h) => h.roles.includes('broker') || h.roles.includes('controller'))) {
    const props = parse(files[`${host.name}/server.properties`])
    assert.equal(props['node.id'], String(ids.get(host.name)))
    assert.equal(props['controller.quorum.voters'], voters)
    // Every quorum member and observer tolerates a few seconds of WAN stall.
    assert.equal(props['controller.quorum.request.timeout.ms'], '5000')
    assert.equal(props['controller.quorum.fetch.timeout.ms'], '6000')
    assert.equal(props['allow.everyone.if.no.acl.found'], 'false')
    assert.equal(props['authorizer.class.name'], 'org.apache.kafka.metadata.authorizer.StandardAuthorizer')
    assert.equal(props['ssl.enabled.protocols'], 'TLSv1.3')
    assert.equal(props['ssl.endpoint.identification.algorithm'], 'https')
    assert.ok(!Object.values(props).some((v) => /PLAINTEXT|SASL_PLAINTEXT/.test(v)), `${host.name}: no plaintext listener`)
    assert.ok(props['super.users'].split(';').includes(`User:${host.name}`))
    assert.match(files[`${host.name}/kafka.env`], new RegExp(`^CLUSTER_ID=${clusterId}$`, 'm'))
    assert.match(files[`${host.name}/compose.yml`], /network_mode: host/)
    if (host.roles.includes('broker')) {
      assert.equal(props['process.roles'], 'broker')
      assert.equal(props['broker.rack'], host.site)
      assert.equal(props['listener.security.protocol.map'], 'CLIENT:SASL_SSL,REPLICATION:SSL,CONTROLLER:SSL')
      assert.equal(props['listener.name.replication.ssl.client.auth'], 'required')
      assert.equal(props['auto.create.topics.enable'], 'false')
      assert.equal(props['unclean.leader.election.enable'], 'false')
      assert.equal(props['min.insync.replicas'], '2')
      assert.equal(props['transaction.state.log.min.isr'], '2')
      assert.equal(props['offsets.topic.replication.factor'], '3')
    } else {
      assert.equal(props['process.roles'], 'controller')
      assert.equal(props['listener.security.protocol.map'], 'CONTROLLER:SSL')
      assert.equal(props['ssl.client.auth'], 'required')
      assert.equal(props.listeners, `CONTROLLER://${host.name}:9093`)
    }
  }
  // Connect/Registry hosts are not Kafka nodes.
  assert.ok(!files['kafka-p-connect-eu/server.properties'])
})

test('DR cluster renders as its own quorum and the inventory is validated', () => {
  const files = renderCluster({ topology, catalog, clusterName: 'dr', inventory: { ...inventoryFor('dr'), clusterId: 'AbCdEfGhIjKlMnOpQrStUv' } })
  assert.equal(parse(files['kafka-d-ctrl-1/server.properties'])['controller.quorum.voters'],
    '1@kafka-d-ctrl-1:9093,2@kafka-d-ctrl-2:9093,3@kafka-d-ctrl-3:9093')
  assert.throws(() => renderCluster({ topology, catalog, clusterName: 'primary', inventory: { clusterId: 'short', hosts: {} } }), /clusterId/)
  assert.throws(() => renderCluster({ topology, catalog, clusterName: 'primary', inventory: { ...inventoryFor('primary'), clusterId: '-bCdEfGhIjKlMnOpQrStUv' } }), /not starting with/)
  const missing = inventoryFor('primary')
  delete missing.hosts['kafka-p-broker-gra']
  assert.throws(() => renderCluster({ topology, catalog, clusterName: 'primary', inventory: missing }), /kafka-p-broker-gra/)
  const injected = inventoryFor('primary')
  injected.hosts['kafka-p-broker-gra'].address = 'x\nallow.everyone.if.no.acl.found=true'
  assert.throws(() => renderCluster({ topology, catalog, clusterName: 'primary', inventory: injected }), /usable address/)
})

test('heap follows the plan and scales down only for the disposable drill', () => {
  const full = renderCluster({ topology, catalog, clusterName: 'primary', inventory: inventoryFor('primary') })
  assert.match(full['kafka-p-broker-eu/kafka.env'], /-Xmx4096m/)
  assert.match(full['kafka-p-ctrl-gra/kafka.env'], /-Xmx1024m/)
  assert.match(full['kafka-p-broker-uk/kafka.env'], /-Xmx3072m/, 'an 8 GB broker keeps 5 GB for page cache')
  assert.match(full['kafka-p-broker-gra/kafka.env'], /-Xmx1536m/, 'a 4 GB stopgap broker keeps 2.5 GB for page cache')
  assert.match(full['kafka-p-ctrl-eu/kafka.env'], /-Xmx1024m/, 'controllers get 1 GB whatever the plan')
  const drill = renderCluster({ topology, catalog, clusterName: 'primary', inventory: inventoryFor('primary'), heapScale: 0.125 })
  assert.match(drill['kafka-p-broker-eu/kafka.env'], /-Xmx512m/)
  assert.match(drill['kafka-p-ctrl-gra/kafka.env'], /-Xmx256m/)
  assert.match(drill['kafka-p-broker-gra/kafka.env'], /-Xmx512m/, 'brokers never go below 512 MB, even in the drill')
})

test('a broker that is not delivered yet can be left out, a controller cannot', () => {
  const inventory = inventoryFor('primary')
  delete inventory.hosts['kafka-p-broker-gra']
  const files = renderCluster({ topology, catalog, clusterName: 'primary', inventory, pendingBrokers: ['kafka-p-broker-gra'] })
  assert.ok(!files['kafka-p-broker-gra/server.properties'])
  assert.ok(files['kafka-p-broker-eu/server.properties'])
  assert.match(parse(files['kafka-p-broker-eu/server.properties'])['super.users'], /User:kafka-p-broker-gra/, 'the pending broker is already trusted for when it joins')
  assert.throws(() => renderCluster({ topology, catalog, clusterName: 'primary', inventory: inventoryFor('primary'), pendingBrokers: ['kafka-p-ctrl-gra'] }), /only brokers/)
})
