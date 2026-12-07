/** Only painted chrome should reserve a native blur patch beneath the WebView. */
export function isVisibleGlassRegion(element: Element): boolean {
  if (!element.isConnected || element.closest("[hidden],[inert]")) return false;
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.tagName !== "DETAILS" || ancestor.hasAttribute("open")) continue;
    const summary = ancestor.querySelector(":scope > summary");
    if (!summary?.contains(element)) return false;
  }
  return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true });
}
