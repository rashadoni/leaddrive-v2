/**
 * A film is taken on a stand that answers on localhost, and the pages write their own address: the kabinet's link, the address
 * of the branch screen. Whoever watches the lesson types what is read there, so the picture shows the address of the live
 * program. Only the words on the page change, never a link.
 */
export const LIVE = "app.leaddrivecrm.org";
export const showLiveAddress = (context) => context.addInitScript((live) => {
  const clean = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue.includes("localhost:")) node.nodeValue = node.nodeValue.replace(/https?:\/\/localhost:\d+/g, `https://${live}`).replace(/localhost:\d+/g, live);
    } else for (const child of node.childNodes) clean(child);
  };
  new MutationObserver((changes) => {
    for (const change of changes) if (change.type === "characterData") clean(change.target); else for (const node of change.addedNodes) clean(node);
  }).observe(document, { childList: true, subtree: true, characterData: true });
}, LIVE);
