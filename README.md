# Browser DOM annotation

Add a note to a visible page element without describing it only in words.

## Usage

1. Open an HTTP(S) page in DSH Desktop's built-in Browser.
2. Click **Annotate a page element** (标注网页元素), the bracket-and-check button immediately left of **Open in system browser** in the browser toolbar.
3. Move over the page and click the element to annotate. Press **Escape** or click the annotation button again to cancel.
4. Review the inserted-content preview, enter the requested change, and choose **Insert into composer**.
5. Review the page address, element locator, DOM excerpt, and note in the current conversation draft, then send it normally.

The plugin captures a CSS selector, a compact DOM excerpt, the element label, its viewport rectangle, and the page title and URL. URL query strings and fragments are omitted, common secret-like attributes and form values are stripped, and scripts are removed from the excerpt. The preview shows the text that will be inserted. It inserts at the current composer selection instead of replacing the existing draft.

## Limitations

- DOM selection uses Electron `webview.executeJavaScript` in the Desktop built-in browser. Ordinary cross-origin iframes cannot be inspected from the DSH Web GUI or from the built-in browser.
- Same-origin child frames can be selected, including frames added or navigated during selection. Closed shadow roots and frames inside shadow DOM cannot be inspected, so selection may fall back to their host.
- Pages that replace their document or navigate while selection is active may require starting selection again.
- The locator is a snapshot of the selected page. Dynamic class names or deeply nested shadow DOM may need manual adjustment.
- The plugin does not modify the inspected page permanently; its hover outline is removed when selection ends.
