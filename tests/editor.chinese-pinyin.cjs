const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Minimal browser-like globals for loading web/ editor intelligence modules
global.window = global;
require('../web/zan-pinyin.js');
require('../web/zan-relations.js');
require('../web/zan-builtins.js');
require('../web/zan-intellisense.js');

const monacoStub = {
    Range: class Range {
        constructor(sl, sc, el, ec) {
            this.startLineNumber = sl;
            this.startColumn = sc;
            this.endLineNumber = el;
            this.endColumn = ec;
        }
    },
    languages: {
        CompletionItemKind: {
            Method: 0, Function: 1, Constructor: 2, Field: 3, Variable: 4,
            Class: 5, Struct: 6, Interface: 7, Module: 8, Property: 9,
            Event: 10, Operator: 11, Unit: 12, Value: 13, Constant: 14,
            Enum: 15, EnumMember: 16, Keyword: 17, Text: 18, Color: 19,
            File: 20, Reference: 21, Snippet: 27
        },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 }
    }
};

function createModel(text) {
    const lines = text.split(/\r?\n/);
    const wordRe = /[A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*/g;
    let version = 1;
    return {
        getValue: () => text,
        getVersionId: () => version,
        getLineContent: (ln) => lines[ln - 1] || '',
        getLineCount: () => lines.length,
        getWordUntilPosition(pos) {
            const line = lines[pos.lineNumber - 1] || '';
            const before = line.slice(0, pos.column - 1);
            const m = /([A-Za-z_\u4e00-\u9fff\u3400-\u4dbf][A-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]*)$/.exec(before);
            const word = m ? m[1] : '';
            return { word, startColumn: pos.column - word.length, endColumn: pos.column };
        },
        getWordAtPosition(pos) {
            const line = lines[pos.lineNumber - 1] || '';
            wordRe.lastIndex = 0;
            let m;
            while ((m = wordRe.exec(line)) !== null) {
                const start = m.index + 1;
                const end = m.index + m[0].length + 1;
                if (pos.column >= start && pos.column <= end) {
                    return { word: m[0], startColumn: start, endColumn: end };
                }
            }
            return null;
        }
    };
}

const sampleSource = `namespace 商城系统;

public class 订单管理器 {
    public string 当前用户 = "张三";
    public int 订单数量 = 0;

    /// <summary>根据单价和数量计算订单总价</summary>
    /// <param name="单价">商品单价</param>
    /// <param name="数量">购买数量</param>
    public double 计算总价(double 单价, int 数量) {
        double 订单总额 = 单价 * 数量;
        return 订单总额;
    }

    public void 重新加载() {
        订单数量 = 0;
    }

    public string 获取UserId() {
        return 当前用户;
    }

    public void 测试调用() {
        var 管理器 = new 订单管理器();
        var 金额 = 管理器.计算总价(12.5, 3);
        管理器.
        var 临时 = 
    }
}
`;

test('ZanPinyin generates accurate initials for Chinese, polyphones and mixed identifiers', () => {
    const py = window.ZanPinyin;
    assert.equal(py.hasChinese('计算总价'), true);
    assert.equal(py.hasChinese('CalculateTotal'), false);

    assert.ok(py.initialsList('计算总价').includes('jszj'));
    assert.ok(py.initialsList('订单管理器').includes('ddglq'));
    assert.ok(py.initialsList('当前用户').includes('dqyh'));

    // Polyphone variants
    const reload = py.initialsList('重新加载');
    assert.ok(reload.includes('cxjz'));
    assert.ok(reload.includes('zxjz'));

    // Mixed Chinese + ASCII camelCase
    const mixed = py.initialsList('获取UserId');
    assert.ok(mixed.includes('hquserid'));
    assert.ok(mixed.includes('hqui'));

    // ASCII filterText with Chinese UI hint in label must not be polluted
    const asciiItem = py.applyToCompletionItem({ label: 'OnTick 生成处理方法', filterText: 'OnTick' });
    assert.equal(asciiItem.filterText, 'OnTick');
});

test('Chinese member completion, general completion, hover, definition and signature help work with pinyin filterText', () => {
    window.ZanIntelliSense.clearWorkspaceIndex();
    window.ZanIntelliSense.indexWorkspaceFile('src/订单管理器.zan', sampleSource);

    const model = createModel(sampleSource);
    window.ZanIntelliSense.bindModelPath(model, 'src/订单管理器.zan');

    // 1. Member completion after `管理器.` (line 26, column 13)
    const memberLine = sampleSource.split('\n').findIndex(l => l.trim() === '管理器.') + 1;
    const memberCol = model.getLineContent(memberLine).indexOf('.') + 2;
    const memberRes = window.ZanIntelliSense.provideCompletions(monacoStub, model, { lineNumber: memberLine, column: memberCol });
    const byLabel = new Map(memberRes.suggestions.map(s => [s.label, s]));

    assert.ok(byLabel.has('计算总价'), 'member list should include 计算总价');
    assert.ok(byLabel.get('计算总价').filterText.includes('jszj'), '计算总价 filterText should include jszj');
    assert.ok(byLabel.has('当前用户'), 'member list should include 当前用户');
    assert.ok(byLabel.get('当前用户').filterText.includes('dqyh'), '当前用户 filterText should include dqyh');
    assert.ok(byLabel.has('重新加载'), 'member list should include 重新加载');
    assert.ok(byLabel.get('重新加载').filterText.includes('cxjz'), '重新加载 filterText should include cxjz');
    assert.ok(byLabel.get('重新加载').filterText.includes('zxjz'), '重新加载 filterText should include zxjz');
    assert.ok(byLabel.has('获取UserId'), 'member list should include 获取UserId');
    assert.ok(byLabel.get('获取UserId').filterText.includes('hquserid'), '获取UserId filterText should include hquserid');
    assert.ok(byLabel.get('获取UserId').filterText.includes('hqui'), '获取UserId filterText should include hqui');

    // 2. General scope completion (line 27, after `var 临时 = `)
    const generalLine = sampleSource.split('\n').findIndex(l => l.includes('var 临时 =')) + 1;
    const generalCol = model.getLineContent(generalLine).length + 1;
    const generalRes = window.ZanIntelliSense.provideCompletions(monacoStub, model, { lineNumber: generalLine, column: generalCol });
    const generalMap = new Map(generalRes.suggestions.map(s => [s.label, s]));

    assert.ok(generalMap.has('管理器'), 'general completion should include local 管理器');
    assert.ok(generalMap.get('管理器').filterText.includes('glq'), '管理器 filterText should include glq');
    assert.ok(generalMap.has('金额'), 'general completion should include local 金额');
    assert.ok(generalMap.get('金额').filterText.includes('je'), '金额 filterText should include je');
    assert.ok(generalMap.has('订单管理器'), 'general completion should include class 订单管理器');
    assert.ok(generalMap.get('订单管理器').filterText.includes('ddglq'), '订单管理器 filterText should include ddglq');

    // Main branch must NOT suggest Chinese syntax keywords or Chinese keyword snippets
    for (const cnKw of ['公开', '类', '文本', '引入', '如果', '返回', '属性', '窗体']) {
        assert.equal(generalMap.has(cnKw), false, `main branch must not include Chinese syntax keyword/snippet: ${cnKw}`);
    }

    // 3. Hover on Chinese method call `管理器.计算总价(12.5, 3)`
    const callLine = sampleSource.split('\n').findIndex(l => l.includes('管理器.计算总价(')) + 1;
    const callCol = model.getLineContent(callLine).indexOf('计算总价') + 2;
    const hover = window.ZanIntelliSense.provideHover(monacoStub, model, { lineNumber: callLine, column: callCol });
    assert.ok(hover && hover.contents.length > 0, 'hover should resolve for Chinese method');
    assert.match(hover.contents.map(c => c.value).join('\n'), /计算总价/);
    assert.match(hover.contents.map(c => c.value).join('\n'), /根据单价和数量计算订单总价/);

    // 4. Go to definition on Chinese method call
    const defs = window.ZanIntelliSense.definitionAt(model, { lineNumber: callLine, column: callCol });
    assert.equal(defs.length, 1);
    assert.equal(defs[0].name, '计算总价');
    assert.equal(defs[0].line, 10);

    // 5. Signature help inside `管理器.计算总价(`
    const sigCol = model.getLineContent(callLine).indexOf('12.5') + 1;
    const sigHelp = window.ZanIntelliSense.provideSignatureHelp(monacoStub, model, { lineNumber: callLine, column: sigCol });
    assert.ok(sigHelp && sigHelp.value.signatures.length > 0, 'signature help should work for Chinese method');
    assert.match(sigHelp.value.signatures[0].label, /计算总价/);
    assert.match(sigHelp.value.signatures[0].parameters[0].documentation || '', /商品单价/);

    // 6. Workspace symbol search & class browser by pinyin initials
    assert.ok(window.ZanIntelliSense.searchSymbols('jszj').some(s => s.name === '计算总价'));
    assert.ok(window.ZanIntelliSense.searchSymbols('ddglq').some(s => s.name === '订单管理器'));
    assert.ok(window.ZanIntelliSense.searchSymbols('cxjz').some(s => s.name === '重新加载'));
    assert.ok(window.ZanIntelliSense.searchSymbols('zxjz').some(s => s.name === '重新加载'));
    assert.ok(window.ZanIntelliSense.searchSymbols('hqui').some(s => s.name === '获取UserId'));

    assert.ok(window.ZanRelations.browseTypes('ddglq').some(e => e.type.name === '订单管理器'));
    assert.ok(window.ZanRelations.browseTypes('jszj').some(e => e.members.some(m => m.symbol.name === '计算总价')));
});

test('editor-language.js configures Chinese wordPattern and excludes Chinese syntax keywords on main', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'web', 'editor-language.js'), 'utf8');
    assert.match(src, /wordPattern:\s*\/\[A-Za-z_\\u4e00-\\u9fff/);
    assert.match(src, /ZanPinyin\.filterText/);
    assert.doesNotMatch(src, /"公开"|"引入"|"命名空间"/);
});
