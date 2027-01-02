"use client"

/**
 * Your own Gemini key — help article (English). For administrators only: it is
 * opened from «Settings → AI keys». The Google steps follow the Google AI
 * Studio docs (key and billing), read on 2026-11-23.
 */
import { HelpCallout, HelpDef, HelpKey, HelpLink, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function AiOwnKeyHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Organization administrator" goal="Pay Google for AI directly: connect your own Gemini key">
        By default the AI runs on the LeadDrive key and there is nothing to do. You need your own key only if
        you decided to pay Google yourself. You will need the company&apos;s Google account and a bank card.
      </HelpScenario>

      <HelpSection title="What changes">
        <dl className="rounded-md border p-3">
          <HelpDef term="Runs on your key">The AI&apos;s conversation in phone calls and the voice assistant. Google bills you for them.</HelpDef>
          <HelpDef term="Stays on the LeadDrive key">The line&apos;s voice and speech recognition in calls — until you connect your own Google Cloud project (below).</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Open <HelpKey>aistudio.google.com/apikey</HelpKey> and sign in to the company&apos;s Google account.</p>
          <HelpCallout kind="see" label="What you'll see">The API keys page. For a new user Google creates a project and a first key itself once you accept the terms.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If there is no key in the list, click <HelpKey>Create API key</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">A new key in the list.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Turn billing on: in the project&apos;s row, in the <HelpKey>Billing Tier</HelpKey> column, click <HelpKey>Set up billing</HelpKey>. Enter the country and the card and prepay (from 5 dollars).</p>
          <HelpCallout kind="see" label="What you'll see">The project moved from the free tier to the paid one. The free tier&apos;s limits are small — calls need the paid tier.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Copy the whole key.</p>
        </HelpStep>
        <HelpStep n={5}>
          <p>In the CRM open <HelpKey>Settings</HelpKey> → <HelpKey>AI keys</HelpKey>. On the Gemini card click <HelpKey>Use my own</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The «Gemini key» field.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Paste the key and click <HelpKey>Check and save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">In the Gemini row — «Your key» and its last 4 characters. If Google refuses the key, the CRM says so and saves nothing.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The voice in calls — in your Google Cloud project">
        <p>They take not a typed key but a service account&apos;s file from your Google Cloud project. It is put on the same page, under the step “Speaks”, at <HelpKey>Google Cloud</HelpKey>.</p>
        <HelpStep n={1}>
          <p>Open <HelpLink href="https://console.cloud.google.com/">console.cloud.google.com</HelpLink>, pick the company&apos;s project at the top (or create one) and enable billing in it.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Enable two APIs in the project — each page has an <HelpKey>Enable</HelpKey> button: <HelpLink href="https://console.cloud.google.com/apis/library/speech.googleapis.com">Cloud Speech-to-Text API</HelpLink> (speech recognition) and <HelpLink href="https://console.cloud.google.com/apis/library/aiplatform.googleapis.com">Agent Platform API</HelpLink> (the voice; formerly Vertex AI API).</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Open <HelpLink href="https://console.cloud.google.com/iam-admin/serviceaccounts">IAM &amp; Admin → Service Accounts</HelpLink> and click <HelpKey>Create service account</HelpKey>. At the roles step give the account two: <HelpKey>Cloud Speech Client</HelpKey> and <HelpKey>Agent Platform User</HelpKey> (formerly Vertex AI User). Give it no other role.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p>In the new account: <HelpKey>Keys</HelpKey> → <HelpKey>Add key</HelpKey> → <HelpKey>Create new key</HelpKey> → <HelpKey>JSON</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The browser downloads a .json file. That is the key: keep it like a password.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>In the CRM, at <HelpKey>Google Cloud</HelpKey>, click <HelpKey>Use my own</HelpKey>, open the file in a text editor, paste its whole content and click <HelpKey>Check and save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The row says «Your key» and the project&apos;s name. If Google does not accept the file, the CRM says so and saves nothing.</HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning" label="Important">The line&apos;s voice is switched to your project by LeadDrive — write to us once the file is saved.</HelpCallout>
      </HelpSection>

      <HelpSection title="Calls to the order line: an OpenRouter key">
        <p>One OpenRouter key pays for two steps of a call: “Hears” and “Answers”. You need it only if you have a phone order line.</p>
        <HelpStep n={1}><p>Open <HelpLink href="https://openrouter.ai/settings/keys">openrouter.ai/settings/keys</HelpLink>, sign in and create a key. The OpenRouter account must have money on it.</p></HelpStep>
        <HelpStep n={2}><p>In the CRM, on the <HelpKey>AI keys</HelpKey> page, at <HelpKey>OpenRouter</HelpKey> click <HelpKey>Use my own</HelpKey>, paste the key and click <HelpKey>Check and save</HelpKey>.</p></HelpStep>
        <HelpCallout kind="tip" label="Important">If the account runs out of money, the call does not break: it goes on with LeadDrive&apos;s key.</HelpCallout>
      </HelpSection>

      <HelpSection title="How to check it works">
        <p>The card has a green “Your key” mark, the last characters of the key and the day it was checked. The service itself now bills you for its work.</p>
      </HelpSection>

      <HelpSection title="Back to how it was">
        <p>On the card click <HelpKey>Remove my key</HelpKey>. The service runs on LeadDrive&apos;s key again.</p>
      </HelpSection>

      <HelpCallout kind="warning" label="Important">
        If Google refuses your key during a call (for example the account ran out of money), the call is not cut off: it runs on the LeadDrive key and is counted as spend on the LeadDrive key.
      </HelpCallout>
      <HelpCallout kind="security" label="Security">
        The key is stored encrypted. Only its last 4 characters are shown, and only to administrators.
      </HelpCallout>
    </div>
  )
}
