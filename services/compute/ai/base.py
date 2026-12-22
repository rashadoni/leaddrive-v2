"""AIService — single entry point for ALL AI calls in LeadDrive CRM."""
import anthropic
import config


class AIService:
    """Centralized AI service. All AI modules use this.call() method."""

    def __init__(self):
        self.client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY) if config.ANTHROPIC_API_KEY else None

    async def call(self, prompt: str, model: str = "claude-haiku-5-5",
                   max_tokens: int = 1024,
                   system: str = "", org_id: str = "") -> str:
        """Single method for ALL Claude API calls."""
        if not self.client:
            return '{"error": "AI not configured"}'

        response = self.client.messages.create(
            model=model,
            # Haiku 5.5 thinks before it answers, takes no temperature: room to think on top.
            max_tokens=max_tokens + 3000,
            system=system or "You are a helpful CRM assistant.",
            messages=[{"role": "user", "content": prompt}],
        )

        return "".join(block.text for block in response.content if block.type == "text")


# Singleton
ai_service = AIService()
