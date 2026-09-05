// --- src/UserFormModal.ts ---
// Multi-field form prompt exposed to Python scripts via request_form.
//
// Field definitions reuse the ScriptSettingDefinition shape (key/type/label/
// default/min/max/step/options/required) so scripts can describe a form with
// the same vocabulary they already use for define_settings().
//
// Cancelling (Esc / close / Cancel button) resolves null — mirroring the B2
// fix in requestUserInput so Python callers fail fast instead of hanging.

import { App, Modal, Notice, Setting } from 'obsidian';
import { t } from './lang/translations';

export type FormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'toggle'
  | 'dropdown'
  | 'slider'
  | 'secret';

export type FormValue = string | number | boolean;
export type FormResult = Record<string, FormValue> | null;

export default class UserFormModal extends Modal {
  private resolved = false;
  /** Live input elements keyed by field key (text/textarea/number/secret). */
  private inputs = new Map<
    string,
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >();
  private toggles = new Map<string, boolean>();
  private values = new Map<string, FormValue>();

  constructor(
    app: App,
    private scriptName: string,
    private title: string,
    private fields: Record<string, unknown>[],
    private onResolve: (result: FormResult) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass('python-bridge-user-form-modal');

    contentEl.createEl('h2', { text: this.scriptName });
    if (this.title) {
      contentEl.createEl('p', { text: this.title });
    }

    for (const field of this.fields) {
      this.renderField(contentEl, field);
    }

    contentEl.createEl('div', { attr: { style: 'margin-top: 1em;' } });
    new Setting(contentEl)
      .addButton((btn) =>
        btn
          .setButtonText(t('MODAL_USER_INPUT_SUBMIT_BUTTON'))
          .setCta()
          .onClick(() => this.submit())
      )
      .addButton((btn) =>
        btn
          .setButtonText(t('ACTIVATION_WARNING_CANCEL'))
          .onClick(() => this.close())
      );
  }

  private renderField(
    contentEl: HTMLElement,
    field: Record<string, unknown>
  ): void {
    const key = typeof field.key === 'string' ? field.key : '';
    if (!key) return; // Malformed field definition — skip silently
    const type = (
      typeof field.type === 'string' ? field.type : 'text'
    ) as FormFieldType;
    const label =
      typeof field.label === 'string' && field.label ? field.label : key;
    const description =
      typeof field.description === 'string' ? field.description : '';
    const required = field.required === true;

    const setting = new Setting(contentEl)
      .setName(label + (required ? ' *' : ''))
      .setDesc(description)
      .setClass('python-bridge-setting-item');

    switch (type) {
      case 'textarea':
        setting.addTextArea((area) => {
          area.inputEl.rows = 3;
          area.setValue(String(this.initialValue(field) ?? ''));
          area.onChange((value) => this.values.set(key, value));
          this.inputs.set(key, area.inputEl);
        });
        break;
      case 'number':
      case 'slider':
        setting.addText((text) => {
          text.inputEl.type = type === 'slider' ? 'range' : 'number';
          if (typeof field.min === 'number')
            text.inputEl.min = String(field.min);
          if (typeof field.max === 'number')
            text.inputEl.max = String(field.max);
          if (typeof field.step === 'number')
            text.inputEl.step = String(field.step);
          const initial = this.initialValue(field);
          text.setValue(initial === undefined ? '' : String(initial));
          text.onChange((value) => {
            const parsed = value === '' ? NaN : parseFloat(value);
            this.values.set(
              key,
              isNaN(parsed) ? Number(field.default ?? 0) : parsed
            );
          });
          this.inputs.set(key, text.inputEl);
        });
        break;
      case 'toggle':
        setting.addToggle((toggle) => {
          const initial = this.initialValue(field);
          toggle.setValue(typeof initial === 'boolean' ? initial : false);
          toggle.onChange(
            (value) => (
              this.values.set(key, value),
              this.toggles.set(key, value)
            )
          );
        });
        break;
      case 'dropdown':
        setting.addDropdown((dropdown) => {
          const options = Array.isArray(field.options) ? field.options : [];
          options.forEach((option) => {
            if (typeof option === 'string') dropdown.addOption(option, option);
            else if (
              typeof option === 'object' &&
              option !== null &&
              'value' in option &&
              'display' in option
            ) {
              const obj = option as { value: unknown; display: unknown };
              dropdown.addOption(String(obj.value), String(obj.display));
            }
          });
          dropdown.setValue(String(this.initialValue(field) ?? ''));
          dropdown.onChange((value) => this.values.set(key, value));
          this.inputs.set(key, dropdown.selectEl);
        });
        break;
      case 'secret':
        setting.addText((text) => {
          text.inputEl.type = 'password';
          text.setValue(String(this.initialValue(field) ?? ''));
          text.onChange((value) => this.values.set(key, value));
          this.inputs.set(key, text.inputEl);
        });
        break;
      case 'text':
      default:
        setting.addText((text) => {
          text.setValue(String(this.initialValue(field) ?? ''));
          text.onChange((value) => this.values.set(key, value));
          this.inputs.set(key, text.inputEl);
        });
        break;
    }
  }

  /** Reads DOM state into the result map (covers inputs not firing onChange). */
  private collectValues(): Record<string, FormValue> {
    const result: Record<string, FormValue> = {};
    for (const field of this.fields) {
      const key = typeof field.key === 'string' ? field.key : '';
      if (!key) continue;
      const input = this.inputs.get(key);
      if (input) {
        if (input instanceof HTMLTextAreaElement) {
          result[key] = input.value;
          continue;
        }
        if (input.type === 'number' || input.type === 'range') {
          const parsed = parseFloat(input.value);
          result[key] = isNaN(parsed) ? Number(field.default ?? 0) : parsed;
          continue;
        }
        result[key] = input.value;
        continue;
      }
      if (this.toggles.has(key)) {
        result[key] = this.toggles.get(key) ?? false;
        continue;
      }
      const tracked = this.values.get(key);
      if (tracked !== undefined) {
        result[key] = tracked;
        continue;
      }
      // Nothing interacted with → fall back to declared default
      const def = field.default;
      if (
        typeof def === 'string' ||
        typeof def === 'number' ||
        typeof def === 'boolean'
      ) {
        result[key] = def;
      } else {
        result[key] = '';
      }
    }
    return result;
  }

  private initialValue(field: Record<string, unknown>): FormValue | undefined {
    const def = field.default;
    return typeof def === 'string' ||
      typeof def === 'number' ||
      typeof def === 'boolean'
      ? def
      : undefined;
  }

  private submit(): void {
    // Required-field validation — refuse to submit with empty mandatory inputs
    for (const field of this.fields) {
      if (field.required !== true) continue;
      const key = typeof field.key === 'string' ? field.key : '';
      const value = this.collectValues()[key];
      if (value === '' || value === undefined || value === null) {
        new Notice(`"${key}": ${t('FORM_FIELD_REQUIRED_NOTICE')}`, 2500);
        return;
      }
    }
    this.settle(this.collectValues());
  }

  /** Resolves exactly once (Esc/close afterwards resolves null). */
  private settle(result: FormResult): void {
    if (!this.resolved) {
      this.resolved = true;
      this.onResolve(result);
    }
    this.close();
  }

  onClose(): void {
    // Dismissed via Esc without submitting → resolve null so Python callers
    // fail fast with a clear cancellation error.
    if (!this.resolved) {
      this.resolved = true;
      this.onResolve(null);
    }
    this.contentEl.empty();
  }
}
