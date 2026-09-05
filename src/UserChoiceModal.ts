// --- src/UserChoiceModal.ts ---
// Selection prompts exposed to Python scripts via request_user_choice.
//
// Two modes:
//   • single  — tap-to-pick list (suggester-like, keyboard friendly)
//   • multi   — checkboxes + explicit Submit
//
// Cancelling always resolves null; the action layer turns that into a clean
// "user cancelled" error instead of leaving HTTP requests hanging (B2 lesson
// applied consistently across ALL interactive actions).

import { App, Modal, Setting } from 'obsidian';
import { t } from './lang/translations';

export type ChoiceResult = string[] | string | null;

export default class UserChoiceModal extends Modal {
  private resolved = false;

  constructor(
    app: App,
    private scriptName: string,
    private message: string,
    private options: string[],
    private multi: boolean,
    private onResolve: (result: ChoiceResult) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass('python-bridge-user-choice-modal');

    contentEl.createEl('h2', { text: this.scriptName });
    contentEl.createEl('p', { text: this.message });

    if (this.multi) {
      const selected = new Set<number>();
      this.options.forEach((option, index) => {
        new Setting(contentEl).setName(option).addToggle((toggle) =>
          toggle.setValue(false).onChange((value) => {
            if (value) selected.add(index);
            else selected.delete(index);
          })
        );
      });
      contentEl.createEl('div', { attr: { style: 'margin-top: 1em;' } });
      new Setting(contentEl)
        .addButton((btn) =>
          btn
            .setButtonText(t('MODAL_USER_INPUT_SUBMIT_BUTTON'))
            .setCta()
            .onClick(() => {
              this.settle(Array.from(selected).map((i) => this.options[i]));
            })
        )
        .addButton((btn) =>
          btn.setButtonText(t('ACTIVATION_WARNING_CANCEL')).onClick(() => {
            this.close();
          })
        );
    } else {
      this.options.forEach((option) => {
        const row = contentEl.createDiv({
          cls: 'python-bridge-choice-row',
        });
        row.createSpan({ text: option });
        row.addEventListener('click', () => {
          this.settle(option);
        });
      });
      // Explicit cancel affordance for touch users
      contentEl.createEl('div', { attr: { style: 'margin-top: 1em;' } });
      new Setting(contentEl).addButton((btn) =>
        btn.setButtonText(t('ACTIVATION_WARNING_CANCEL')).onClick(() => {
          this.close();
        })
      );
    }
  }

  /** Resolves exactly once (Esc/close afterwards is a no-op). */
  private settle(result: ChoiceResult): void {
    if (!this.resolved) {
      this.resolved = true;
      this.onResolve(result);
    }
    this.close();
  }

  onClose(): void {
    // If closed via Esc without picking → resolve null so Python callers
    // fail fast instead of waiting for their request timeout.
    this.settle(null);
    this.contentEl.empty();
  }
}
