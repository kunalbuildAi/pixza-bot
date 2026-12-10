// Content script: extracts bounded page snapshots and runs scoped UI actions.
(() => {
  if (globalThis.__threebotContentLoaded) return;
  globalThis.__threebotContentLoaded = true;

  const MAX_TEXT = 12000;
  const MAX_ELEMENTS = 80;
  const refMap = new Map();

  function isVisible(el) {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function labelFor(el) {
    const aria = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title");
    if (aria) return aria.trim().slice(0, 120);
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label?.textContent) return label.textContent.trim().slice(0, 120);
    }
    return (el.innerText || el.value || "").replace(/\s+/g, " ").trim().slice(0, 120);
  }

  function readPage() {
    refMap.clear();
    const candidates = document.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="textbox"], [contenteditable="true"]',
    );
    const elements = [];
    let index = 1;
    for (const el of candidates) {
      if (elements.length >= MAX_ELEMENTS) break;
      if (!isVisible(el)) continue;
      const ref = `e${index++}`;
      refMap.set(ref, el);
      elements.push({
        ref,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role") || undefined,
        type: el.getAttribute("type") || undefined,
        label: labelFor(el),
      });
    }
    const selection = String(window.getSelection?.() ?? "").trim().slice(0, 2000);
    const textPreview = (document.body?.innerText || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
    return {
      url: location.href,
      title: document.title,
      ...(selection ? { selection } : {}),
      textPreview,
      elements,
    };
  }

  function setInputValue(el, value) {
    el.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    if (el.isContentEditable) {
      el.textContent = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }
    return false;
  }

  function act(msg) {
    if (msg.action === "scroll") {
      window.scrollBy({ top: Number(msg.deltaY) || 500, behavior: "smooth" });
      return { ok: true };
    }
    if (msg.action === "click") {
      const el = refMap.get(msg.ref);
      if (!el || !el.isConnected) throw new Error(`Element ${msg.ref ?? ""} not found. Read page again.`);
      el.scrollIntoView({ block: "center", inline: "center" });
      el.click();
      return { ok: true, ref: msg.ref };
    }
    if (msg.action === "type") {
      const el = msg.ref ? refMap.get(msg.ref) : document.activeElement;
      if (!el || !(el instanceof HTMLElement)) throw new Error("Target input element not found.");
      if (!setInputValue(el, String(msg.text ?? ""))) throw new Error("Target element is not editable.");
      return { ok: true };
    }
    if (msg.action === "fill_secret") {
      const active = document.activeElement;
      const selector = msg.field === "username"
        ? 'input[type="email"], input[name*="user" i], input[name*="email" i], input[type="text"]'
        : 'input[type="password"]';
      const el = active instanceof HTMLInputElement && (msg.field === "username" || active.type === "password")
        ? active
        : document.querySelector(selector);
      if (!(el instanceof HTMLInputElement)) throw new Error(`No ${msg.field} field found on this page.`);
      setInputValue(el, String(msg.value ?? ""));
      return { ok: true, field: msg.field };
    }
    throw new Error(`Unsupported content action: ${msg.action}`);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    try {
      if (message?.type === "threebot.read_page") {
        sendResponse({ ok: true, result: readPage() });
        return false;
      }
      if (message?.type === "threebot.act") {
        sendResponse({ ok: true, result: act(message.payload) });
        return false;
      }
    } catch (error) {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return false;
  });
})();
