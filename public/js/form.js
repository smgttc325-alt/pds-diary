import { h } from './dom.js';
import { PRIORITIES } from './format.js';

export function field(name, label, control, hint) {
  control.id = `field-${name}`;
  control.name = name;
  if (hint) control.setAttribute('aria-describedby', `hint-${name}`);
  return h('div', { class: 'field' }, h('label', { for: control.id }, label), control,
    hint && h('p', { class: 'hint', id: `hint-${name}` }, hint));
}

export function dateInput(value, props) {
  return h('input', { type: 'date', min: '2000-01-01', max: '2099-12-31', value: value ?? '', ...props });
}

export function dateTimeInput() {
  return h('input', { type: 'datetime-local', required: true, min: '2000-01-01T00:00', max: '2099-12-31T23:59' });
}

export function priorityField(value = 2) {
  const select = h('select', {}, [3, 2, 1].map((p) => h('option', { value: String(p) }, PRIORITIES[p])));
  select.value = String(value);
  return field('priority', '우선순위', select);
}

export function durationField(label, total) {
  const number = (max, value) => h('input', { type: 'number', min: 0, max, step: 1, inputmode: 'numeric', value });
  return h('fieldset', {}, h('legend', {}, label),
    h('div', { class: 'pair' },
      field('hours', '시간', number(1666, total === undefined ? '' : String(Math.floor(total / 60)))),
      field('minutes', '분', number(59, total === undefined ? '' : String(total % 60)))));
}

export const totalMinutes = (values) => Number(values.hours) * 60 + Number(values.minutes);

// A button that runs once at a time and shows a failure in the given message element.
export function actionButton(label, style, message, action) {
  return h('button', {
    type: 'button',
    class: `button ${style}`,
    onclick: async (event) => {
      const pressed = event.currentTarget;
      pressed.disabled = true;
      message.textContent = '';
      try {
        await action();
      } catch (error) {
        message.textContent = error.message;
      }
      pressed.disabled = false;
    },
  }, label);
}

// A form that saves once at a time and shows the server's message next to the button.
export function savingForm(fields, saveLabel, send) {
  const message = h('p', { class: 'error', role: 'alert' });
  const save = h('button', { type: 'submit', class: 'button primary' }, saveLabel);
  const form = h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      save.disabled = true;
      message.textContent = '';
      try {
        await send(Object.fromEntries(new FormData(form)));
      } catch (error) {
        message.textContent = error.message;
        save.disabled = false;
        form.elements[error.field?.endsWith('_minutes') ? 'hours' : error.field]?.focus();
      }
    },
  }, fields, message, save);
  return form;
}
