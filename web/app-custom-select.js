/**
 * ZanAppCustomSelect — Universal Portal Fixed Custom Select Dropdown Enhancer.
 * Extracted from web/app.js.
 */
(function (global) {
  "use strict";

  function init(ctx) {
    const { escapeHtml, llmProviderSelect } = ctx;
    const activePortalMenus = new Set();

    function closeAllCustomSelects() {
      Array.from(activePortalMenus).forEach(fn => {
        try { fn(); } catch (e) {}
      });
      activePortalMenus.clear();
    }

    function enhanceCustomSelect(selectEl) {
      if (!selectEl || !selectEl.parentNode || selectEl.dataset.customEnhanced) return;
      selectEl.dataset.customEnhanced = "true";
      selectEl.style.display = "none";

      const box = document.createElement("div");
      box.className = "custom-select-box";
      if (selectEl.classList.contains("form-control") || selectEl.classList.contains("team-role-select")) {
        box.classList.add("full-width");
      }
      if (selectEl.classList.contains("model-ctx-select") || selectEl.id === "quickModelCtx") {
        box.classList.add("compact-select");
      }
      if (selectEl.id) box.id = "custom_box_" + selectEl.id;

      const trigger = document.createElement("div");
      trigger.className = "custom-select-trigger";
      trigger.innerHTML = `
      <span class="custom-select-label"></span>
      <span class="custom-select-arrow">▼</span>
    `;

      const menu = document.createElement("div");
      menu.className = "custom-select-menu";
      menu.style.display = "none";

      box.appendChild(trigger);
      try {
        selectEl.parentNode.insertBefore(box, selectEl.nextSibling);
      } catch (err) {
        console.warn("enhanceCustomSelect insertBefore skipped:", err);
        return;
      }

      function updateOptions() {
        menu.innerHTML = "";
        const options = selectEl.options ? Array.from(selectEl.options) : [];
        if (options.length === 0) {
          const labelSpan = trigger.querySelector(".custom-select-label");
          if (labelSpan) labelSpan.textContent = selectEl.value || "(无选项)";
          return;
        }
        const selOpt = (selectEl.selectedIndex >= 0 && selectEl.options[selectEl.selectedIndex]) ? selectEl.options[selectEl.selectedIndex] : options[0];
        const labelSpan = trigger.querySelector(".custom-select-label");
        if (labelSpan && selOpt) {
          labelSpan.textContent = selOpt.textContent;
          trigger.title = selOpt.textContent;
        }

        options.forEach(opt => {
          const item = document.createElement("div");
          item.className = "custom-select-option" + (opt.value === selectEl.value ? " selected" : "");
          item.dataset.value = opt.value;
          item.innerHTML = `
          <span class="opt-label">${escapeHtml(opt.textContent)}</span>
          <span class="opt-check">✓</span>
        `;
          item.addEventListener("click", (e) => {
            e.stopPropagation();
            selectEl.value = opt.value;
            selectEl.dispatchEvent(new Event("change"));
            updateOptions();
            closeMenu();
          });
          menu.appendChild(item);
        });
      }

      function positionPortalMenu() {
        const rect = trigger.getBoundingClientRect();
        const menuW = Math.max(Math.round(rect.width), 170);
        menu.style.minWidth = menuW + "px";
        menu.style.maxWidth = Math.min(420, window.innerWidth - 16) + "px";

        const estHeight = Math.min(280, Math.max(44, (selectEl.options ? selectEl.options.length : 1) * 32 + 12));
        const spaceBelow = window.innerHeight - rect.bottom;
        const preferTop = (selectEl.dataset.placement === "top") || !!box.closest(".composer-footer-hints");
        const openUp = (preferTop && rect.top > 120) || (spaceBelow < estHeight + 12 && rect.top > spaceBelow);

        let left = Math.round(rect.left);
        if (left + menuW > window.innerWidth - 10) {
          left = Math.max(8, window.innerWidth - menuW - 10);
        }
        menu.style.left = left + "px";

        if (openUp) {
          menu.style.top = "auto";
          menu.style.bottom = Math.max(8, Math.round(window.innerHeight - rect.top + 4)) + "px";
        } else {
          menu.style.bottom = "auto";
          menu.style.top = Math.round(rect.bottom + 4) + "px";
        }
      }

      function closeMenu() {
        box.classList.remove("open");
        menu.style.display = "none";
        if (menu.parentNode === document.body) {
          document.body.removeChild(menu);
        }
        activePortalMenus.delete(closeMenu);
      }

      function toggleMenu() {
        const isOpen = box.classList.contains("open");
        if (isOpen) {
          closeMenu();
        } else {
          closeAllCustomSelects();
          updateOptions();
          box.classList.add("open");
          document.body.appendChild(menu);
          positionPortalMenu();
          menu.style.display = "block";
          activePortalMenus.add(closeMenu);
        }
      }

      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleMenu();
      });

      menu.addEventListener("click", (e) => {
        e.stopPropagation();
      });

      selectEl.addEventListener("change", () => {
        updateOptions();
      });

      selectEl._syncCustomSelect = updateOptions;
      updateOptions();
    }

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".custom-select-box") && !e.target.closest(".custom-select-menu")) {
        closeAllCustomSelects();
      }
    });
    window.addEventListener("resize", closeAllCustomSelects);
    window.addEventListener("scroll", (e) => {
      if (activePortalMenus.size > 0) {
        const t = e.target;
        if (!t || !t.closest || !t.closest(".custom-select-menu")) {
          closeAllCustomSelects();
        }
      }
    }, true);

    try {
      [
        "personaSelect",
        "contextModelSelect",
        "quickModelCat",
        "quickModelCtx",
        "roleArchitectSelect",
        "roleCoderSelect",
        "roleTesterSelect",
        "roleAuditorSelect",
        "globalDevModelSelect",
        "defaultVisionModelSelect",
        "defaultImageModelSelect"
      ].forEach(id => {
        const el = document.getElementById(id);
        if (el) enhanceCustomSelect(el);
      });
      if (llmProviderSelect) enhanceCustomSelect(llmProviderSelect);
    } catch (err) {
      console.warn("enhanceCustomSelect safe wrapper:", err);
    }

    return { enhanceCustomSelect, closeAllCustomSelects };
  }

  global.ZanAppCustomSelect = { init };
})(typeof window !== "undefined" ? window : globalThis);
