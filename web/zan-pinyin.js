/**
 * ZanPinyin — Lightweight zero-dependency Chinese pinyin initials helper
 * for Monaco completion filterText and workspace symbol search.
 */
(function (global) {
    "use strict";

    const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
    const SEGMENT_RE = /[\u4e00-\u9fff\u3400-\u4dbf]|[A-Za-z0-9]+/g;

    // Pinyin initial boundaries sorted by zh-Hans-CN collation (23 initials; no i/u/v).
    // Each entry is [initial, representative first character of that initial in zh-Hans pinyin order].
    const BOUNDARIES = [
        ["a", "阿"], ["b", "八"], ["c", "擦"], ["d", "哒"], ["e", "鹅"],
        ["f", "发"], ["g", "旮"], ["h", "哈"], ["j", "讥"], ["k", "喀"],
        ["l", "垃"], ["m", "妈"], ["n", "拿"], ["o", "喔"], ["p", "趴"],
        ["q", "七"], ["r", "呥"], ["s", "撒"], ["t", "他"], ["w", "哇"],
        ["x", "夕"], ["y", "丫"], ["z", "匝"]
    ];

    // High-frequency programming polyphonic characters whose readings have different initials.
    const POLYPHONES = {
        "重": ["c", "z"], "查": ["c", "z"], "行": ["x", "h"], "长": ["c", "z"],
        "调": ["d", "t"], "解": ["j", "x"], "传": ["c", "z"], "参": ["c", "s"],
        "藏": ["c", "z"], "单": ["d", "s"], "会": ["h", "k"], "降": ["j", "x"],
        "校": ["x", "j"], "卡": ["k", "q"], "乐": ["l", "y"], "率": ["l", "s"],
        "秘": ["m", "b"], "便": ["b", "p"], "屏": ["p", "b"], "奇": ["q", "j"],
        "强": ["q", "j"], "区": ["q", "o"], "圈": ["q", "j"], "省": ["s", "x"],
        "盛": ["s", "c"], "识": ["s", "z"], "说": ["s", "y"], "宿": ["s", "x"],
        "提": ["t", "d"], "弹": ["t", "d"], "系": ["x", "j"], "曾": ["c", "z"],
        "折": ["z", "s"], "属": ["s", "z"], "朝": ["c", "z"], "泊": ["b", "p"],
        "薄": ["b", "p"], "辟": ["p", "b"], "仇": ["c", "q"], "给": ["g", "j"],
        "勾": ["g", "k"], "句": ["j", "g"], "炮": ["p", "b"], "瀑": ["p", "b"],
        "曝": ["b", "p"], "栖": ["q", "x"], "刹": ["s", "c"], "汤": ["t", "s"],
        "尉": ["w", "y"], "厦": ["x", "s"], "纤": ["x", "q"], "巷": ["x", "h"],
        "攒": ["z", "c"], "粘": ["z", "n"], "召": ["z", "s"], "乘": ["c", "s"],
        "角": ["j", "g"], "间": ["j", "g"], "壳": ["k", "q"], "落": ["l", "l"],
        "模": ["m", "m"], "胖": ["p", "p"], "石": ["s", "d"], "数": ["s", "s"],
        "褪": ["t", "t"], "血": ["x", "x"], "约": ["y", "y"], "着": ["z", "z"]
    };

    // Keep only genuinely distinct multi-initial entries.
    const MULTI_INITIALS = Object.create(null);
    for (const [ch, list] of Object.entries(POLYPHONES)) {
        const uniq = [...new Set(list)];
        if (uniq.length > 1) MULTI_INITIALS[ch] = uniq;
    }

    let collator = null;
    try {
        if (typeof Intl !== "undefined" && typeof Intl.Collator === "function") {
            collator = new Intl.Collator("zh-Hans-CN", { sensitivity: "base" });
        }
    } catch (_) {
        collator = null;
    }

    // Verify collation actually sorts Chinese by pinyin (some minimal ICU builds fall back to codepoint order).
    const collationWorks = (() => {
        if (!collator) return false;
        try {
            return collator.compare("阿", "八") < 0 &&
                collator.compare("八", "擦") < 0 &&
                collator.compare("计", "算") < 0 &&
                collator.compare("总", "价") > 0;
        } catch (_) {
            return false;
        }
    })();

    const charCache = new Map();
    const textCache = new Map();

    function hasChinese(text) {
        return typeof text === "string" && CJK_RE.test(text);
    }

    function lookupSingleInitial(ch) {
        if (!collationWorks) return "";
        if (collator.compare(ch, BOUNDARIES[0][1]) < 0) return "";
        let lo = 0, hi = BOUNDARIES.length - 1, ans = 0;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            if (collator.compare(ch, BOUNDARIES[mid][1]) >= 0) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return BOUNDARIES[ans][0];
    }

    function charInitials(ch) {
        if (!ch) return [];
        const cached = charCache.get(ch);
        if (cached) return cached;
        let result;
        if (MULTI_INITIALS[ch]) {
            result = MULTI_INITIALS[ch];
        } else if (CJK_RE.test(ch)) {
            const letter = lookupSingleInitial(ch);
            result = letter ? [letter] : [];
        } else {
            result = [];
        }
        if (charCache.size > 8192) charCache.clear();
        charCache.set(ch, result);
        return result;
    }

    function camelInitials(asciiWord) {
        const parts = asciiWord.match(/[A-Z]+(?=[A-Z][a-z]|\d|$)|[A-Z]?[a-z]+|\d+/g);
        if (!parts || parts.length <= 1) return "";
        return parts.map(p => p[0].toLowerCase()).join("");
    }

    function initialsList(text, maxVariants = 8) {
        if (!hasChinese(text)) return [];
        const cacheKey = text + "\0" + maxVariants;
        const cached = textCache.get(cacheKey);
        if (cached) return cached;

        const segments = text.match(SEGMENT_RE);
        if (!segments || !segments.length) return [];

        let variants = [""];
        let hasMixedCamel = false;
        const camelVariants = [""];

        for (const seg of segments) {
            if (CJK_RE.test(seg)) {
                const letters = charInitials(seg);
                if (!letters.length) continue;
                const next = [];
                for (const prefix of variants) {
                    for (const l of letters) {
                        next.push(prefix + l);
                        if (next.length >= maxVariants) break;
                    }
                    if (next.length >= maxVariants) break;
                }
                variants = next;

                const nextCamel = [];
                for (const prefix of camelVariants) {
                    for (const l of letters) {
                        nextCamel.push(prefix + l);
                        if (nextCamel.length >= maxVariants) break;
                    }
                    if (nextCamel.length >= maxVariants) break;
                }
                camelVariants.length = 0;
                camelVariants.push(...nextCamel);
            } else {
                const lower = seg.toLowerCase();
                variants = variants.map(prefix => prefix + lower);
                const shortCamel = camelInitials(seg);
                if (shortCamel && shortCamel !== lower) {
                    hasMixedCamel = true;
                    for (let i = 0; i < camelVariants.length; i++) camelVariants[i] += shortCamel;
                } else {
                    for (let i = 0; i < camelVariants.length; i++) camelVariants[i] += lower;
                }
            }
        }

        const out = [];
        const seen = new Set();
        for (const v of variants) {
            if (v && !seen.has(v)) {
                seen.add(v);
                out.push(v);
            }
        }
        if (hasMixedCamel) {
            for (const v of camelVariants) {
                if (v && !seen.has(v) && out.length < maxVariants * 2) {
                    seen.add(v);
                    out.push(v);
                }
            }
        }

        if (textCache.size > 4096) textCache.clear();
        textCache.set(cacheKey, out);
        return out;
    }

    function filterText(label, existingFilterText) {
        const base = existingFilterText || label || "";
        if (!hasChinese(base)) return existingFilterText;
        const initials = initialsList(base);
        if (!initials.length) return existingFilterText;
        return base + " " + initials.join(" ");
    }

    function applyToCompletionItem(item) {
        if (!item || !item.label) return item;
        const label = typeof item.label === "string" ? item.label : item.label.label;
        const base = item.filterText || label;
        if (!hasChinese(base)) return item;
        const enhanced = filterText(label, item.filterText);
        if (enhanced && enhanced !== item.filterText) {
            item.filterText = enhanced;
            item._pinyinFilter = true;
        }
        return item;
    }

    const api = {
        CJK_RE,
        hasChinese,
        charInitials,
        initialsList,
        filterText,
        applyToCompletionItem
    };

    global.ZanPinyin = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof window !== "undefined" ? window : globalThis);
