// Tab / Shift+Tab inside a translation box jumps straight to the next / previous translation box,
// skipping the buttons in between. Translation boxes are marked with the data attribute below.
// On the last box of the page Tab keeps its normal behaviour.
export const TRANSLATION_FIELD = { 'data-translation-field': '' };

export function handleTranslationTab(e) {
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
  const fields = [...document.querySelectorAll('textarea[data-translation-field]')];
  const i = fields.indexOf(e.currentTarget);
  const next = fields[i + (e.shiftKey ? -1 : 1)];
  if (i === -1 || !next) return;
  e.preventDefault();
  next.focus();
  const end = next.value.length;
  next.setSelectionRange(end, end);
  next.scrollIntoView({ block: 'nearest' });
}
