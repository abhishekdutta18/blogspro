/**
 * row-actions.js — one delegated click listener per table, so stored ids travel as data
 * attributes and are never compiled as inline script.
 */
const bound = new WeakMap();

/**
 * Run `actions[button.dataset.action](id, button)` for clicks on `[data-action]` buttons.
 * Safe to call on every render: later calls replace the actions without adding listeners.
 */
export function bindRowActions(container, actions) {
  const isBound = bound.has(container);
  bound.set(container, actions);
  if (isBound) return;
  container.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || !container.contains(button)) return;
    const { action, id } = button.dataset;
    const current = bound.get(container);
    if (Object.hasOwn(current, action)) current[action](id, button);
  });
}
