import type { QuickCommand } from '../shared/ipc.js';
import { filterCommands } from '../shared/quick-commands.js';

const bridge = window.aetherDesktop;
const input = document.getElementById('query') as HTMLInputElement;
const list = document.getElementById('results') as HTMLUListElement;
const message = document.getElementById('message') as HTMLSpanElement;

let commands: QuickCommand[] = [];
let visible: QuickCommand[] = [];
let selected = 0;

function setMessage(text: string, isError = false): void {
  message.textContent = text;
  message.classList.toggle('error', isError);
}

function render(): void {
  visible = filterCommands(commands, input.value);
  if (selected >= visible.length) selected = Math.max(0, visible.length - 1);
  list.replaceChildren();
  if (visible.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'No matching commands';
    list.append(empty);
    input.setAttribute('aria-activedescendant', '');
    return;
  }
  // Group headers only make sense for the unfiltered list; a search shows a flat ranking.
  const grouped = input.value.trim().length === 0;
  let lastGroup = '';
  visible.forEach((command, index) => {
    if (grouped && command.group !== lastGroup) {
      lastGroup = command.group;
      const header = document.createElement('li');
      header.className = 'group';
      header.setAttribute('role', 'presentation');
      header.textContent = command.group;
      list.append(header);
    }
    const item = document.createElement('li');
    item.className = 'item';
    item.id = `cmd-${index}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === selected));
    item.setAttribute('aria-disabled', String(!command.enabled));
    item.dataset['id'] = command.id;

    const text = document.createElement('div');
    text.className = 'text';
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = command.title;
    text.append(title);
    const sub = command.enabled ? command.subtitle : command.disabledReason;
    if (sub) {
      const subtitle = document.createElement('span');
      subtitle.className = 'subtitle';
      subtitle.textContent = sub;
      text.append(subtitle);
    }
    item.append(text);

    if (command.checked !== undefined) {
      const badge = document.createElement('span');
      badge.className = command.checked ? 'badge on' : 'badge';
      badge.textContent = command.checked ? 'On' : 'Off';
      item.append(badge);
    } else if (!command.enabled) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'Unavailable';
      item.append(badge);
    }

    item.addEventListener('mousemove', () => {
      if (selected !== index) {
        selected = index;
        updateSelection();
      }
    });
    item.addEventListener('click', () => {
      selected = index;
      void runSelected();
    });
    list.append(item);
  });
  updateSelection();
}

function updateSelection(): void {
  for (const node of list.querySelectorAll<HTMLLIElement>('.item')) {
    const isSelected = node.id === `cmd-${selected}`;
    node.setAttribute('aria-selected', String(isSelected));
    if (isSelected) node.scrollIntoView({ block: 'nearest' });
  }
  input.setAttribute('aria-activedescendant', visible.length ? `cmd-${selected}` : '');
}

async function refresh(): Promise<void> {
  try {
    commands = await bridge.quick.list();
    render();
  } catch (error) {
    setMessage(`Could not load commands: ${String(error)}`, true);
  }
}

async function runSelected(): Promise<void> {
  const command = visible[selected];
  if (!command) return;
  if (!command.enabled) {
    setMessage(command.disabledReason ?? 'This command is unavailable', true);
    return;
  }
  try {
    const result = await bridge.quick.run(command.id);
    setMessage(result.message ?? '', !result.ok);
    if (result.keepOpen) {
      await refresh();
    } else {
      input.value = '';
      selected = 0;
      await bridge.quick.hide();
    }
  } catch (error) {
    setMessage(`Command failed: ${String(error)}`, true);
  }
}

input.addEventListener('input', () => {
  selected = 0;
  setMessage('');
  render();
});

document.addEventListener('keydown', (event) => {
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      if (visible.length) selected = (selected + 1) % visible.length;
      updateSelection();
      break;
    case 'ArrowUp':
      event.preventDefault();
      if (visible.length) selected = (selected - 1 + visible.length) % visible.length;
      updateSelection();
      break;
    case 'Enter':
      event.preventDefault();
      void runSelected();
      break;
    case 'Escape':
      event.preventDefault();
      input.value = '';
      selected = 0;
      void bridge.quick.hide();
      break;
    default:
      break;
  }
});

bridge.quick.onChanged(() => {
  setMessage('');
  input.focus();
  input.select();
  void refresh();
});

window.addEventListener('focus', () => input.focus());
void refresh();
