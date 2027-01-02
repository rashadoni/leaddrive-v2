-- An organization's own OpenRouter key (owner, 2027-01-02): the order line's own voice service hears and answers through it.
ALTER TABLE "tenant_ai_credentials" DROP CONSTRAINT "tenant_ai_credentials_provider_check";
ALTER TABLE "tenant_ai_credentials" ADD CONSTRAINT "tenant_ai_credentials_provider_check"
  CHECK ("provider" IN ('anthropic', 'gemini', 'openai', 'voyage', 'google_vision', 'google_speech', 'openrouter'));
