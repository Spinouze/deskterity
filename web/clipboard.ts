/** Without a secure address, as on a phone at home, the browser only knows the former way. */
function copyFormerly(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.className = 'unseen';
  // Behind an open window, nothing can be selected.
  const place = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
  place.append(field);
  field.select();
  const isDone = document.execCommand('copy');
  field.remove();
  return isDone;
}

/** Whether the text is copied: the browser may refuse. */
export async function copyText(text: string): Promise<boolean> {
  if (!window.isSecureContext) return copyFormerly(text);
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}
