@component
export class DailyPrompt extends BaseScriptComponent {
  @input
  promptText: Text

  private readonly prompts: string[] = [
    "Something colorful",
    "A quiet corner",
    "Look up",
    "A tiny detail",
    "Your favorite shape",
    "Light and shadow",
    "Something that makes you smile"
  ]

  onAwake(): void {
    this.createEvent("OnStartEvent").bind(() => this.updatePrompt())
  }

  private updatePrompt(): void {
    if (!this.promptText) {
      console.error("[DailyPrompt] Prompt Text is not assigned")
      return
    }
    const now = new Date()
    const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000)
    this.promptText.text = this.prompts[((day % this.prompts.length) + this.prompts.length) % this.prompts.length]
    this.promptText.renderOrder = 30
    this.promptText.depthTest = false
    this.promptText.textFill.color = new vec4(1, 1, 1, 1)
  }
}
