/** A new element with its class and, when given, its text (always as text, never as markup). */
export const el = (tag: string, cls = "", text?: string) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
};
