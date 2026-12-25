/** Creates an element, assigns its properties, and appends its children. */
export type Build = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  props?: Partial<HTMLElementTagNameMap[Tag]>,
  children?: (Node | string)[],
) => HTMLElementTagNameMap[Tag];

/**
 * Makes the element factory of a document. Text reaches the page only as text nodes and properties, never as markup.
 * @param doc - The document that owns the new elements.
 * @returns A function that creates an element, assigns its properties, and appends its children.
 */
export function builder(doc: Document): Build {
  return (tag, props = {}, children = []) => {
    const element = Object.assign(doc.createElement(tag), props);
    element.append(...children);
    return element;
  };
}
