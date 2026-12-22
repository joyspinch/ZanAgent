/**
 * ZanIntelliSenseCatalog — Static keywords, primitives, snippets & type catalog.
 * Extracted from web/zan-intellisense.js (T-24).
 */
(function () {
    "use strict";

    // =========================================================================
    // 1. Keywords & Built-in Types
    // =========================================================================
    const ZAN_KEYWORDS = [
        { label: "using", detail: "导入命名空间", doc: "导入模块或命名空间，如 `using Zan.Gui;`" },
        { label: "namespace", detail: "命名空间声明", doc: "定义逻辑命名空间" },
        { label: "public", detail: "访问修饰符", doc: "公开可见成员" },
        { label: "private", detail: "访问修饰符", doc: "仅当前类型内部可见" },
        { label: "protected", detail: "访问修饰符", doc: "当前类型及派生类型可见" },
        { label: "internal", detail: "访问修饰符", doc: "当前程序集内可见" },
        { label: "static", detail: "静态修饰符", doc: "属于类型本身而非实例" },
        { label: "readonly", detail: "只读修饰符", doc: "仅可在声明或构造函数中赋值" },
        { label: "const", detail: "常量修饰符", doc: "编译期常量" },
        { label: "class", detail: "类声明", doc: "定义引用类型" },
        { label: "struct", detail: "结构体声明", doc: "定义值类型" },
        { label: "interface", detail: "接口声明", doc: "定义契约接口" },
        { label: "enum", detail: "枚举声明", doc: "定义命名整型常量集合" },
        { label: "virtual", detail: "虚方法修饰符", doc: "允许派生类重写" },
        { label: "override", detail: "重写修饰符", doc: "重写基类虚方法或抽象方法" },
        { label: "abstract", detail: "抽象修饰符", doc: "抽象类或无实现成员" },
        { label: "sealed", detail: "密封修饰符", doc: "禁止继承或重写" },
        { label: "async", detail: "异步修饰符", doc: "声明异步方法" },
        { label: "await", detail: "异步等待", doc: "等待 Task 完成并解包结果" },
        { label: "var", detail: "隐式类型推断", doc: "由编译器根据初始化表达式推断局部变量类型" },
        { label: "new", detail: "实例化对象", doc: "创建类型实例或数组" },
        { label: "this", detail: "当前实例引用", doc: "指向当前对象实例" },
        { label: "base", detail: "基类引用", doc: "访问基类成员或构造函数" },
        { label: "return", detail: "返回语句", doc: "从当前方法返回" },
        { label: "if", detail: "条件分支", doc: "条件判断" },
        { label: "else", detail: "否则分支", doc: "条件不成立时执行" },
        { label: "switch", detail: "多路分支", doc: "基于值或模式匹配分发" },
        { label: "case", detail: "分支标签", doc: "switch 分支项" },
        { label: "default", detail: "默认分支 / 默认值", doc: "switch 默认分支或类型默认值" },
        { label: "for", detail: "计数循环", doc: "标准 for 循环" },
        { label: "foreach", detail: "集合遍历", doc: "遍历可枚举集合" },
        { label: "while", detail: "条件循环", doc: "条件为真时循环执行" },
        { label: "do", detail: "后置条件循环", doc: "至少执行一次的循环" },
        { label: "break", detail: "跳出循环/switch", doc: "终止最内层循环或 switch" },
        { label: "continue", detail: "继续下一次迭代", doc: "跳过本次循环剩余语句" },
        { label: "try", detail: "异常捕获块", doc: "包裹可能抛出异常的代码" },
        { label: "catch", detail: "异常处理块", doc: "捕获并处理异常" },
        { label: "finally", detail: "最终执行块", doc: "无论是否异常都会执行的清理块" },
        { label: "throw", detail: "抛出异常", doc: "抛出异常对象" },
        { label: "null", detail: "空引用字面量", doc: "表示无对象引用" },
        { label: "true", detail: "布尔真值", doc: "bool 字面量 true" },
        { label: "false", detail: "布尔假值", doc: "bool 字面量 false" },
        { label: "void", detail: "无返回值", doc: "方法不返回任何值" },
        { label: "in", detail: "foreach/泛型修饰", doc: "用于 foreach 迭代或逆变" },
        { label: "out", detail: "输出参数", doc: "按引用传递输出参数" },
        { label: "ref", detail: "引用参数", doc: "按引用传递参数" },
        { label: "is", detail: "类型检查", doc: "检查表达式运行时类型" },
        { label: "as", detail: "安全类型转换", doc: "尝试转换类型，失败返回 null" },
        { label: "typeof", detail: "类型反射", doc: "获取类型元数据" },
        { label: "nameof", detail: "符号名常量", doc: "获取变量、类型或成员的名称字符串" },
        { label: "extern", detail: "外部函数声明", doc: "声明原生/FFI 外部实现" },
        // 官方中文关键字与内置类型别名（与编译器 TokenTable.zan 保持一致）
        { label: "命名空间", detail: "命名空间声明 (namespace)", doc: "定义逻辑命名空间（等同于 `namespace`）" },
        { label: "引入", detail: "导入命名空间 (using)", doc: "导入模块或命名空间，如 `引入 Zan.Gui;`（等同于 `using`）" },
        { label: "类", detail: "类声明 (class)", doc: "定义引用类型（等同于 `class`）" },
        { label: "结构体", detail: "结构体声明 (struct)", doc: "定义值类型（等同于 `struct`）" },
        { label: "接口", detail: "接口声明 (interface)", doc: "定义契约接口（等同于 `interface`）" },
        { label: "枚举", detail: "枚举声明 (enum)", doc: "定义命名整型常量集合（等同于 `enum`）" },
        { label: "委托", detail: "委托声明 (delegate)", doc: "定义函数签名委托类型（等同于 `delegate`）" },
        { label: "公开", detail: "访问修饰符 (public)", doc: "公开可见成员（等同于 `public`）" },
        { label: "私有", detail: "访问修饰符 (private)", doc: "仅当前类型内部可见（等同于 `private`）" },
        { label: "保护", detail: "访问修饰符 (protected)", doc: "当前类型及派生类型可见（等同于 `protected`）" },
        { label: "内部", detail: "访问修饰符 (internal)", doc: "当前程序集内可见（等同于 `internal`）" },
        { label: "静态", detail: "静态修饰符 (static)", doc: "属于类型本身而非实例（等同于 `static`）" },
        { label: "虚拟", detail: "虚方法修饰符 (virtual)", doc: "允许派生类重写（等同于 `virtual`）" },
        { label: "重写", detail: "重写修饰符 (override)", doc: "重写基类虚方法或抽象方法（等同于 `override`）" },
        { label: "抽象", detail: "抽象修饰符 (abstract)", doc: "抽象类或无实现成员（等同于 `abstract`）" },
        { label: "密封", detail: "密封修饰符 (sealed)", doc: "禁止继承或重写（等同于 `sealed`）" },
        { label: "只读", detail: "只读修饰符 (readonly)", doc: "仅可在声明或构造函数中赋值（等同于 `readonly`）" },
        { label: "常量", detail: "常量修饰符 (const)", doc: "编译期常量（等同于 `const`）" },
        { label: "异步", detail: "异步修饰符 (async)", doc: "声明异步方法（等同于 `async`）" },
        { label: "等待", detail: "异步等待 (await)", doc: "等待 Task 完成并解包结果（等同于 `await`）" },
        { label: "外部", detail: "外部函数声明 (extern)", doc: "声明原生/FFI 外部实现（等同于 `extern`）" },
        { label: "不安全", detail: "不安全上下文 (unsafe)", doc: "允许指针与底层内存操作（等同于 `unsafe`）" },
        { label: "弱引用", detail: "弱引用修饰符 (weak)", doc: "声明弱引用避免循环引用（等同于 `weak`）" },
        { label: "如果", detail: "条件分支 (if)", doc: "条件判断（等同于 `if`）" },
        { label: "否则", detail: "否则分支 (else)", doc: "条件不成立时执行（等同于 `else`）" },
        { label: "循环", detail: "计数循环 (for)", doc: "标准 for 循环（等同于 `for`）" },
        { label: "遍历", detail: "集合遍历 (foreach)", doc: "遍历可枚举集合（等同于 `foreach`）" },
        { label: "当", detail: "条件循环 (while)", doc: "条件为真时循环执行（等同于 `while`）" },
        { label: "执行", detail: "后置条件循环 (do)", doc: "至少执行一次的循环（等同于 `do`）" },
        { label: "匹配", detail: "多路分支 (switch)", doc: "基于值或模式匹配分发（等同于 `switch`）" },
        { label: "分支", detail: "分支标签 (case)", doc: "switch 分支项（等同于 `case`）" },
        { label: "默认", detail: "默认分支 / 默认值 (default)", doc: "switch 默认分支或类型默认值（等同于 `default`）" },
        { label: "返回", detail: "返回语句 (return)", doc: "从当前方法返回（等同于 `return`）" },
        { label: "跳出", detail: "跳出循环/匹配 (break)", doc: "终止最内层循环或匹配（等同于 `break`）" },
        { label: "继续", detail: "继续下一次迭代 (continue)", doc: "跳过本次循环剩余语句（等同于 `continue`）" },
        { label: "尝试", detail: "异常捕获块 (try)", doc: "包裹可能抛出异常的代码（等同于 `try`）" },
        { label: "捕获", detail: "异常处理块 (catch)", doc: "捕获并处理异常（等同于 `catch`）" },
        { label: "最终", detail: "最终执行块 (finally)", doc: "无论是否异常都会执行的清理块（等同于 `finally`）" },
        { label: "抛出", detail: "抛出异常 (throw)", doc: "抛出异常对象（等同于 `throw`）" },
        { label: "延迟", detail: "延迟执行 (defer)", doc: "离开当前作用域时执行清理（等同于 `defer`）" },
        { label: "锁定", detail: "互斥锁块 (lock)", doc: "获取对象互斥锁（等同于 `lock`）" },
        { label: "跳转", detail: "标签跳转 (goto)", doc: "跳转到指定标签（等同于 `goto`）" },
        { label: "无返回", detail: "内置类型 (void)", doc: "方法不返回任何值（等同于 `void`）" },
        { label: "空", detail: "内置类型 (void)", doc: "方法不返回任何值（等同于 `void`）" },
        { label: "布尔", detail: "内置类型 (bool)", doc: "布尔类型（等同于 `bool`）" },
        { label: "字节", detail: "内置类型 (byte)", doc: "8 位无符号整数（等同于 `byte`）" },
        { label: "有符号字节", detail: "内置类型 (sbyte)", doc: "8 位有符号整数（等同于 `sbyte`）" },
        { label: "窄整", detail: "内置类型 (sbyte)", doc: "8 位有符号整数（等同于 `sbyte`）" },
        { label: "短整数", detail: "内置类型 (short)", doc: "16 位有符号整数（等同于 `short`）" },
        { label: "短整", detail: "内置类型 (short)", doc: "16 位有符号整数（等同于 `short`）" },
        { label: "无符号短整数", detail: "内置类型 (ushort)", doc: "16 位无符号整数（等同于 `ushort`）" },
        { label: "无短", detail: "内置类型 (ushort)", doc: "16 位无符号整数（等同于 `ushort`）" },
        { label: "整数", detail: "内置类型 (int)", doc: "32 位有符号整数（等同于 `int`）" },
        { label: "无符号整数", detail: "内置类型 (uint)", doc: "32 位无符号整数（等同于 `uint`）" },
        { label: "无整", detail: "内置类型 (uint)", doc: "32 位无符号整数（等同于 `uint`）" },
        { label: "长整数", detail: "内置类型 (long)", doc: "64 位有符号整数（等同于 `long`）" },
        { label: "长整", detail: "内置类型 (long)", doc: "64 位有符号整数（等同于 `long`）" },
        { label: "无符号长整数", detail: "内置类型 (ulong)", doc: "64 位无符号整数（等同于 `ulong`）" },
        { label: "无长", detail: "内置类型 (ulong)", doc: "64 位无符号整数（等同于 `ulong`）" },
        { label: "原生整数", detail: "内置类型 (nint)", doc: "指针宽度有符号整数（等同于 `nint`）" },
        { label: "指整", detail: "内置类型 (nint)", doc: "指针宽度有符号整数（等同于 `nint`）" },
        { label: "单精度", detail: "内置类型 (float)", doc: "32 位浮点数（等同于 `float`）" },
        { label: "浮点", detail: "内置类型 (float)", doc: "32 位浮点数（等同于 `float`）" },
        { label: "双精度", detail: "内置类型 (double)", doc: "64 位浮点数（等同于 `double`）" },
        { label: "小数", detail: "内置类型 (double)", doc: "64 位浮点数（等同于 `double`）" },
        { label: "高精度", detail: "内置类型 (decimal)", doc: "高精度十进制数（等同于 `decimal`）" },
        { label: "高精", detail: "内置类型 (decimal)", doc: "高精度十进制数（等同于 `decimal`）" },
        { label: "字符", detail: "内置类型 (char)", doc: "Unicode 字符（等同于 `char`）" },
        { label: "字符串", detail: "内置类型 (string)", doc: "UTF-8 不可变字符串（等同于 `string`）" },
        { label: "文本", detail: "内置类型 (string)", doc: "UTF-8 不可变字符串（等同于 `string`）" },
        { label: "对象", detail: "内置类型 (object)", doc: "所有类型的根基类（等同于 `object`）" },
        { label: "自动", detail: "隐式类型推断 (var)", doc: "由编译器根据初始化表达式推断局部变量类型（等同于 `var`）" },
        { label: "绑定", detail: "不可变绑定 (let)", doc: "声明只读局部变量绑定（等同于 `let`）" },
        { label: "新建", detail: "实例化对象 (new)", doc: "创建类型实例或数组（等同于 `new`）" },
        { label: "当前", detail: "当前实例引用 (this)", doc: "指向当前对象实例（等同于 `this`）" },
        { label: "基类", detail: "基类引用 (base)", doc: "访问基类成员或构造函数（等同于 `base`）" },
        { label: "真", detail: "布尔真值 (true)", doc: "布尔字面量 true（等同于 `true`）" },
        { label: "假", detail: "布尔假值 (false)", doc: "布尔字面量 false（等同于 `false`）" },
        { label: "空值", detail: "空引用字面量 (null)", doc: "表示无对象引用（等同于 `null`）" },
        { label: "属于", detail: "类型检查 (is)", doc: "检查表达式运行时类型（等同于 `is`）" },
        { label: "转为", detail: "安全类型转换 (as)", doc: "尝试转换类型，失败返回空值（等同于 `as`）" },
        { label: "在", detail: "遍历/泛型修饰 (in)", doc: "用于遍历迭代或逆变（等同于 `in`）" },
        { label: "引用", detail: "引用参数 (ref)", doc: "按引用传递参数（等同于 `ref`）" },
        { label: "输出", detail: "输出参数 (out)", doc: "按引用传递输出参数（等同于 `out`）" },
        { label: "类型信息", detail: "类型反射 (typeof)", doc: "获取类型元数据（等同于 `typeof`）" },
        { label: "字节大小", detail: "类型大小 (sizeof)", doc: "获取类型占用字节数（等同于 `sizeof`）" },
        { label: "运算符", detail: "运算符重载 (operator)", doc: "声明自定义运算符重载（等同于 `operator`）" },
        { label: "约束", detail: "泛型约束 (where)", doc: "指定泛型类型参数约束（等同于 `where`）" },
        { label: "条件", detail: "模式/异常守卫 (when)", doc: "为分支或异常捕获附加条件（等同于 `when`）" },
        { label: "非", detail: "逻辑非模式 (not)", doc: "模式取反（等同于 `not`）" },
        { label: "栈分配", detail: "栈内存分配 (stackalloc)", doc: "在调用栈上分配连续内存（等同于 `stackalloc`）" },
        { label: "固定", detail: "固定指针块 (fixed)", doc: "固定托管对象地址以供指针访问（等同于 `fixed`）" },
        { label: "读取", detail: "属性读取器 (get)", doc: "属性 getter 访问器（等同于 `get`）" },
        { label: "写入", detail: "属性写入器 (set)", doc: "属性 setter 访问器（等同于 `set`）" }
    ];

    const ZAN_PRIMITIVES = [
        "int", "long", "short", "byte", "sbyte", "uint", "ulong", "ushort",
        "float", "double", "decimal", "bool", "char", "string", "object",
        "int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64",
        "float32", "float64", "usize", "isize"
    ];

    // 英文关键字 / 内置类型 -> 官方中文别名（短别名优先）
    const EN_TO_CN_ALIASES = {
        using: ["引入"], namespace: ["命名空间"],
        class: ["类"], struct: ["结构体"], interface: ["接口"], enum: ["枚举"], delegate: ["委托"],
        public: ["公开"], private: ["私有"], protected: ["保护"], internal: ["内部"],
        static: ["静态"], virtual: ["虚拟"], override: ["重写"], abstract: ["抽象"], sealed: ["密封"],
        readonly: ["只读"], const: ["常量"], async: ["异步"], await: ["等待"], extern: ["外部"],
        unsafe: ["不安全"], weak: ["弱引用"],
        if: ["如果"], else: ["否则"], for: ["循环"], foreach: ["遍历"], while: ["当"], do: ["执行"],
        switch: ["匹配"], case: ["分支"], default: ["默认"],
        return: ["返回"], break: ["跳出"], continue: ["继续"],
        try: ["尝试"], catch: ["捕获"], finally: ["最终"], throw: ["抛出"],
        defer: ["延迟"], lock: ["锁定"], goto: ["跳转"],
        void: ["空", "无返回"], bool: ["布尔"], byte: ["字节"], sbyte: ["窄整", "有符号字节"],
        short: ["短整", "短整数"], ushort: ["无短", "无符号短整数"],
        int: ["整数"], uint: ["无整", "无符号整数"],
        long: ["长整", "长整数"], ulong: ["无长", "无符号长整数"], nint: ["指整", "原生整数"],
        float: ["浮点", "单精度"], double: ["小数", "双精度"], decimal: ["高精", "高精度"],
        char: ["字符"], string: ["文本", "字符串"], object: ["对象"],
        var: ["自动"], let: ["绑定"], new: ["新建"], this: ["当前"], base: ["基类"],
        true: ["真"], false: ["假"], null: ["空值"],
        is: ["属于"], as: ["转为"], in: ["在"], ref: ["引用"], out: ["输出"],
        typeof: ["类型信息"], sizeof: ["字节大小"], operator: ["运算符"],
        where: ["约束"], when: ["条件"], not: ["非"], stackalloc: ["栈分配"], fixed: ["固定"],
        get: ["读取"], set: ["写入"]
    };

    // =========================================================================
    // 2. Visual Studio C#-Style Live Snippets
    // =========================================================================
    const ZAN_SNIPPETS = [
        {
            label: "cw",
            detail: "Console.WriteLine(...) [VS Snippet]",
            doc: "快速输出一行文本到控制台",
            insertText: "Console.WriteLine(${1:\"Hello\"});$0"
        },
        {
            label: "prop",
            detail: "public T Name { get; set; } [VS Snippet]",
            doc: "定义自动属性",
            insertText: "public ${1:string} ${2:PropertyName} { get; set; }$0"
        },
        {
            label: "ctor",
            detail: "构造函数 [VS Snippet]",
            doc: "生成类构造函数",
            insertText: "public ${1:ClassName}(${2}) {\n\t$0\n}"
        },
        {
            label: "class",
            detail: "public class ... [VS Snippet]",
            doc: "定义新类",
            insertText: "public class ${1:MyClass} {\n\t$0\n}"
        },
        {
            label: "struct",
            detail: "public struct ... [VS Snippet]",
            doc: "定义结构体",
            insertText: "public struct ${1:MyStruct} {\n\tpublic ${2:int} ${3:Value};\n\t$0\n}"
        },
        {
            label: "interface",
            detail: "public interface ... [VS Snippet]",
            doc: "定义接口",
            insertText: "public interface I${1:Service} {\n\t${2:void} ${3:Execute}();\n}"
        },
        {
            label: "enum",
            detail: "public enum ... [VS Snippet]",
            doc: "定义枚举",
            insertText: "public enum ${1:Status} {\n\t${2:Pending},\n\t${3:Running},\n\t${4:Completed}\n}"
        },
        {
            label: "for",
            detail: "for (int i = 0; i < len; i++) [VS Snippet]",
            doc: "标准计数循环",
            insertText: "for (int ${1:i} = 0; ${1:i} < ${2:count}; ${1:i}++) {\n\t$0\n}"
        },
        {
            label: "foreach",
            detail: "foreach (var item in collection) [VS Snippet]",
            doc: "集合遍历循环",
            insertText: "foreach (var ${1:item} in ${2:collection}) {\n\t$0\n}"
        },
        {
            label: "if",
            detail: "if (cond) { ... } [VS Snippet]",
            doc: "条件分支",
            insertText: "if (${1:condition}) {\n\t$0\n}"
        },
        {
            label: "ife",
            detail: "if (...) { ... } else { ... } [VS Snippet]",
            doc: "双路条件分支",
            insertText: "if (${1:condition}) {\n\t$2\n} else {\n\t$0\n}"
        },
        {
            label: "try",
            detail: "try { ... } catch (Exception ex) { ... } [VS Snippet]",
            doc: "异常捕获结构",
            insertText: "try {\n\t$1\n} catch (Exception ${2:ex}) {\n\tConsole.WriteLine(${2:ex}.Message);\n\t$0\n}"
        },
        {
            label: "main",
            detail: "static int Main(string[] args) [VS Snippet]",
            doc: "Zan 程序入口方法",
            insertText: "public class Program {\n\tpublic static int Main(string[] args) {\n\t\t$0\n\t\treturn 0;\n\t}\n}"
        },
        {
            label: "asyncm",
            detail: "public async Task<T> MethodAsync() [VS Snippet]",
            doc: "异步方法模板",
            insertText: "public async Task<${1:string}> ${2:FetchAsync}(${3}) {\n\t$0\n}"
        },
        {
            label: "form",
            detail: "Zan.Gui [HtmlView] 流式窗口模板 [Zan.Gui Snippet]",
            doc: "创建一个现代 Zan.Gui AOT [HtmlView] 响应式流式桌面窗口",
            insertText: "using System;\nusing Zan.Gui;\nusing Zan.Gui.Core.Binding;\nusing Zan.Gui.Markup;\nusing Zan.Gui.Markup.Forms;\n\n[HtmlView(\"${1:MainForm}.html\")]\npublic partial class ${1:MainForm} : Form {\n\tpublic Signal<string> ${2:StatusText} = new Signal<string>(\"${3:就绪}\");\n\n\tpublic void ${4:OnActionClick}() {\n\t\tthis.${2:StatusText}.Set(\"已执行\");\n\t\t$0\n\t}\n}\n\nclass Program {\n\tpublic static void Main() {\n\t\t${1:MainForm} form = new ${1:MainForm}();\n\t\tform.Show();\n\t}\n}"
        },
        {
            label: "sig",
            detail: "public Signal<T> Name = new Signal<T>(...) [Zan.Gui Snippet]",
            doc: "声明 Zan.Gui AOT 响应式绑定状态 Signal<T>",
            insertText: "public Signal<${1:string}> ${2:StateText} = new Signal<${1:string}>(${3:\"\"});$0"
        },
        {
            label: "evt",
            detail: "public void OnControlClick() [Zan.Gui Snippet]",
            doc: "声明伴生 HTML @click / @change 事件响应方法",
            insertText: "public void On${1:Action}Click() {\n\t$0\n}"
        },
        // 中文编程快捷代码片段（支持拼音与中文首字母搜索）
        {
            label: "输出",
            detail: "Console.WriteLine(...) [中文片段]",
            doc: "快速输出一行文本到控制台",
            insertText: "Console.WriteLine(${1:\"你好\"});$0"
        },
        {
            label: "属性",
            detail: "公开 文本 名称 { 读取; 写入; } [中文片段]",
            doc: "定义中文风格自动属性",
            insertText: "公开 ${1:文本} ${2:属性名} { 读取; 写入; }$0"
        },
        {
            label: "构造",
            detail: "公开 类名() { ... } [中文片段]",
            doc: "生成中文风格类构造函数",
            insertText: "公开 ${1:类名}(${2}) {\n\t$0\n}"
        },
        {
            label: "类模板",
            detail: "公开 类 ... [中文片段]",
            doc: "定义新类（中文风格）",
            insertText: "公开 类 ${1:我的类} {\n\t$0\n}"
        },
        {
            label: "结构体模板",
            detail: "公开 结构体 ... [中文片段]",
            doc: "定义结构体（中文风格）",
            insertText: "公开 结构体 ${1:我的结构体} {\n\t公开 ${2:整数} ${3:数值};\n\t$0\n}"
        },
        {
            label: "接口模板",
            detail: "公开 接口 ... [中文片段]",
            doc: "定义接口（中文风格）",
            insertText: "公开 接口 ${1:服务接口} {\n\t${2:空} ${3:执行}();\n}"
        },
        {
            label: "枚举模板",
            detail: "公开 枚举 ... [中文片段]",
            doc: "定义枚举（中文风格）",
            insertText: "公开 枚举 ${1:状态} {\n\t${2:待处理},\n\t${3:运行中},\n\t${4:已完成}\n}"
        },
        {
            label: "循环模板",
            detail: "循环 (整数 i = 0; i < 数量; i++) [中文片段]",
            doc: "标准计数循环（中文风格）",
            insertText: "循环 (整数 ${1:i} = 0; ${1:i} < ${2:数量}; ${1:i}++) {\n\t$0\n}"
        },
        {
            label: "遍历模板",
            detail: "遍历 (自动 项 在 集合) [中文片段]",
            doc: "集合遍历循环（中文风格）",
            insertText: "遍历 (自动 ${1:项} 在 ${2:集合}) {\n\t$0\n}"
        },
        {
            label: "如果模板",
            detail: "如果 (条件) { ... } [中文片段]",
            doc: "条件分支（中文风格）",
            insertText: "如果 (${1:条件}) {\n\t$0\n}"
        },
        {
            label: "如果否则",
            detail: "如果 (...) { ... } 否则 { ... } [中文片段]",
            doc: "双路条件分支（中文风格）",
            insertText: "如果 (${1:条件}) {\n\t$2\n} 否则 {\n\t$0\n}"
        },
        {
            label: "尝试模板",
            detail: "尝试 { ... } 捕获 (Exception 异常) { ... } [中文片段]",
            doc: "异常捕获结构（中文风格）",
            insertText: "尝试 {\n\t$1\n} 捕获 (Exception ${2:异常}) {\n\tConsole.WriteLine(${2:异常}.Message);\n\t$0\n}"
        },
        {
            label: "主函数",
            detail: "公开 静态 整数 Main(文本[] args) [中文片段]",
            doc: "Zan 中文风格程序入口",
            insertText: "公开 类 Program {\n\t公开 静态 整数 Main(文本[] args) {\n\t\t$0\n\t\t返回 0;\n\t}\n}"
        },
        {
            label: "异步方法",
            detail: "公开 异步 Task<文本> ...() [中文片段]",
            doc: "中文风格异步方法模板",
            insertText: "公开 异步 Task<${1:文本}> ${2:获取数据Async}(${3}) {\n\t$0\n}"
        },
        {
            label: "窗体",
            detail: "Zan.Gui [HtmlView] 中文窗体模板 [中文片段]",
            doc: "创建中文风格 Zan.Gui [HtmlView] 响应式桌面窗口",
            insertText: "引入 System;\n引入 Zan.Gui;\n引入 Zan.Gui.Core.Binding;\n引入 Zan.Gui.Markup;\n引入 Zan.Gui.Markup.Forms;\n\n[HtmlView(\"${1:主窗体}.html\")]\n公开 partial 类 ${1:主窗体} : Form {\n\t公开 Signal<文本> ${2:状态文本} = 新建 Signal<文本>(\"${3:就绪}\");\n\n\t公开 空 ${4:点击执行}() {\n\t\t当前.${2:状态文本}.Set(\"已执行\");\n\t\t$0\n\t}\n}\n\n类 Program {\n\t公开 静态 空 Main() {\n\t\t自动 窗体 = 新建 ${1:主窗体}();\n\t\t窗体.Show();\n\t}\n}"
        },
        {
            label: "信号",
            detail: "公开 Signal<文本> 名称 = 新建 Signal<文本>(...) [中文片段]",
            doc: "声明中文风格 Zan.Gui 响应式状态 Signal<T>",
            insertText: "公开 Signal<${1:文本}> ${2:状态文本} = 新建 Signal<${1:文本}>(${3:\"\"});$0"
        },
        {
            label: "事件",
            detail: "公开 空 点击事件() [中文片段]",
            doc: "声明中文风格伴生 HTML @click 事件响应方法",
            insertText: "公开 空 ${1:点击处理}() {\n\t$0\n}"
        }
    ];

    // =========================================================================
    // 3. Rich Zan Standard Library & Zan.Gui Type Catalog
    // kind: 'method' | 'property' | 'event' | 'field'
    // =========================================================================
    const CONTROL_BASE_MEMBERS = [
        { name: "Text", kind: "property", type: "string", doc: "控件当前文本内容" },
        { name: "Id", kind: "property", type: "string", doc: "控件 HTML id 标识" },
        { name: "Visible", kind: "property", type: "bool", doc: "控制控件是否可见" },
        { name: "Enabled", kind: "property", type: "bool", doc: "控制控件是否可交互" },
        { name: "SetText", kind: "method", sig: "(string text)", ret: "void", doc: "更新控件显示文本并触发重绘" },
        { name: "SetProp", kind: "method", sig: "(string name, string value)", ret: "void", doc: "设置 HTML/控件属性（如 value、placeholder、variant 等）" },
        { name: "GetProp", kind: "method", sig: "(string name)", ret: "string", doc: "读取控件属性值" },
        { name: "SetStyle", kind: "method", sig: "(string property, string value)", ret: "void", doc: "动态修改流式 CSS 样式属性" },
        { name: "AddClass", kind: "method", sig: "(string className)", ret: "void", doc: "添加 CSS 类名" },
        { name: "RemoveClass", kind: "method", sig: "(string className)", ret: "void", doc: "移除 CSS 类名" },
        { name: "OnClick", kind: "method", sig: "(Action handler)", ret: "void", doc: "注册点击回调闭包" },
        { name: "Focus", kind: "method", sig: "()", ret: "void", doc: "将输入焦点移动到此控件" }
    ];

    const TYPE_CATALOG = {
        Console: {
            doc: "标准控制台输入输出静态类",
            members: [
                { name: "WriteLine", kind: "method", sig: "(string value)", ret: "void", doc: "输出文本并换行" },
                { name: "Write", kind: "method", sig: "(string value)", ret: "void", doc: "输出文本（不换行）" },
                { name: "ReadLine", kind: "method", sig: "()", ret: "string", doc: "从标准输入读取一行文本" },
                { name: "Clear", kind: "method", sig: "()", ret: "void", doc: "清空控制台缓冲区" }
            ]
        },
        File: {
            staticOnly: true,
            doc: "文件系统静态读写工具",
            members: [
                { name: "ReadAllText", kind: "method", sig: "(string path)", ret: "string", doc: "读取文件全部 UTF-8 文本" },
                { name: "WriteAllText", kind: "method", sig: "(string path, string content)", ret: "void", doc: "将文本覆写到指定文件" },
                { name: "AppendAllText", kind: "method", sig: "(string path, string content)", ret: "void", doc: "向文件末尾追加文本" },
                { name: "Exists", kind: "method", sig: "(string path)", ret: "bool", doc: "检查文件是否存在" },
                { name: "Delete", kind: "method", sig: "(string path)", ret: "void", doc: "删除指定文件" },
                { name: "Copy", kind: "method", sig: "(string source, string dest)", ret: "void", doc: "复制文件到目标路径" },
                { name: "Move", kind: "method", sig: "(string source, string dest)", ret: "void", doc: "移动或重命名文件" },
                { name: "Move", kind: "method", sig: "(string source, string dest, bool overwrite)", ret: "void", doc: "移动文件，可指定是否覆盖目标" },
                { name: "ReadAllBytes", kind: "method", sig: "(string path)", ret: "byte[]", doc: "读取整个文件的字节" },
                { name: "WriteAllBytes", kind: "method", sig: "(string path, byte[] data)", ret: "void", doc: "将字节数组写入文件" },
                { name: "ReadAllLines", kind: "method", sig: "(string path)", ret: "List<string>", doc: "按行读取文件" },
                { name: "WriteAllLines", kind: "method", sig: "(string path, List<string> lines)", ret: "void", doc: "逐行写入文件" },
                { name: "GetLastWriteTime", kind: "method", sig: "(string path)", ret: "long", doc: "上次写入时间（Unix 秒）" }
            ]
        },
        FileInfo: {
            staticOnly: true,
            doc: "文件和目录元数据",
            members: [
                { name: "GetLastWriteTime", kind: "method", sig: "(string path)", ret: "long", doc: "上次写入时间（Unix 秒）" },
                { name: "GetCreationTime", kind: "method", sig: "(string path)", ret: "long", doc: "创建时间（Unix 秒）" },
                { name: "GetLastAccessTime", kind: "method", sig: "(string path)", ret: "long", doc: "上次访问时间（Unix 秒）" },
                { name: "GetLength", kind: "method", sig: "(string path)", ret: "long", doc: "文件字节数" },
                { name: "GetAttributes", kind: "method", sig: "(string path)", ret: "long", doc: "读取文件属性" }
            ]
        },
        Directory: {
            staticOnly: true,
            doc: "目录枚举与管理静态类",
            members: [
                { name: "Exists", kind: "method", sig: "(string path)", ret: "bool", doc: "检查目录是否存在" },
                { name: "CreateDirectory", kind: "method", sig: "(string path)", ret: "void", doc: "递归创建目录" },
                { name: "GetFiles", kind: "method", sig: "(string path)", ret: "List<string>", doc: "获取目录下的文件路径列表" },
                { name: "GetDirectories", kind: "method", sig: "(string path)", ret: "List<string>", doc: "获取子目录列表" },
                { name: "GetCurrentDirectory", kind: "method", sig: "()", ret: "string", doc: "获取当前工作目录" },
                { name: "Delete", kind: "method", sig: "(string path)", ret: "void", doc: "删除目录" },
                { name: "ExistsOnDisk", kind: "method", sig: "(string path)", ret: "bool", doc: "检查磁盘目录是否存在" },
                { name: "CreateDirectoryRecursive", kind: "method", sig: "(string path)", ret: "void", doc: "递归创建目录" },
                { name: "GetFileNames", kind: "method", sig: "(string path)", ret: "List<string>", doc: "获取文件名列表" },
                { name: "GetFiles", kind: "method", sig: "(string path, string searchPattern)", ret: "List<string>", doc: "按搜索模式枚举文件" },
                { name: "GetFiles", kind: "method", sig: "(string path, string searchPattern, bool recursive)", ret: "List<string>", doc: "按搜索模式枚举文件，可选择递归" },
                { name: "GetDirectories", kind: "method", sig: "(string path, string searchPattern, bool recursive)", ret: "List<string>", doc: "按搜索模式枚举子目录，可选择递归" },
                { name: "GetDirectoryPaths", kind: "method", sig: "(string path)", ret: "List<string>", doc: "获取子目录路径" },
                { name: "SetCurrentDirectory", kind: "method", sig: "(string path)", ret: "void", doc: "设置当前工作目录" },
                { name: "DeleteRecursive", kind: "method", sig: "(string path)", ret: "bool", doc: "递归删除目录及其中的内容" }
            ]
        },
        Path: {
            staticOnly: true,
            doc: "跨平台路径拼接与解析工具",
            members: [
                { name: "Combine", kind: "method", sig: "(string path1, string path2)", ret: "string", doc: "拼接路径片段" },
                { name: "GetFileName", kind: "method", sig: "(string path)", ret: "string", doc: "提取文件名（含扩展名）" },
                { name: "GetFileNameWithoutExtension", kind: "method", sig: "(string path)", ret: "string", doc: "提取不含扩展名的文件名" },
                { name: "GetExtension", kind: "method", sig: "(string path)", ret: "string", doc: "提取扩展名（如 .zan）" },
                { name: "GetDirectoryName", kind: "method", sig: "(string path)", ret: "string", doc: "提取父目录路径" },
                { name: "GetFullPath", kind: "method", sig: "(string path)", ret: "string", doc: "解析为绝对路径" },
                { name: "ChangeExtension", kind: "method", sig: "(string path, string extension)", ret: "string", doc: "替换扩展名" },
                { name: "IsPathRooted", kind: "method", sig: "(string path)", ret: "bool", doc: "判断路径是否包含根目录" },
                { name: "GetTempPath", kind: "method", sig: "()", ret: "string", doc: "获取临时目录" },
                { name: "Normalize", kind: "method", sig: "(string path)", ret: "string", doc: "规范化路径" },
                { name: "GetRelativePath", kind: "method", sig: "(string relativeTo, string path)", ret: "string", doc: "计算相对路径" },
                { name: "IsUnder", kind: "method", sig: "(string dir, string path)", ret: "bool", doc: "判断路径是否位于指定目录内" }
            ]
        },
        Environment: {
            doc: "运行环境与环境变量信息",
            members: [
                { name: "GetEnvironmentVariable", kind: "method", sig: "(string name)", ret: "string", doc: "读取环境变量值" },
                { name: "SetEnvironmentVariable", kind: "method", sig: "(string name, string value)", ret: "void", doc: "设置当前进程环境变量" },
                { name: "Exit", kind: "method", sig: "(int exitCode)", ret: "void", doc: "以指定退出码结束进程" },
                { name: "CurrentDirectory", kind: "property", type: "string", doc: "当前工作目录" },
                { name: "NewLine", kind: "property", type: "string", doc: "当前平台换行符" }
            ]
        },
        DateTime: {
            doc: "日期与时间戳工具",
            members: [
                { name: "Now", kind: "property", type: "DateTime", doc: "当前本地时间" },
                { name: "UtcNow", kind: "property", type: "DateTime", doc: "当前 UTC 时间" },
                { name: "UnixTimeSeconds", kind: "method", sig: "()", ret: "long", doc: "返回 Unix 秒级时间戳" },
                { name: "ToString", kind: "method", sig: "(string format)", ret: "string", doc: "按格式输出日期时间字符串" }
            ]
        },
        Math: {
            doc: "常用数学函数库",
            members: [
                { name: "Abs", kind: "method", sig: "(double value)", ret: "double", doc: "绝对值" },
                { name: "Abs", kind: "method", sig: "(int value)", ret: "int", doc: "绝对值" },
                { name: "Min", kind: "method", sig: "(double a, double b)", ret: "double", doc: "返回较小值" },
                { name: "Min", kind: "method", sig: "(int a, int b)", ret: "int", doc: "返回较小值" },
                { name: "Max", kind: "method", sig: "(double a, double b)", ret: "double", doc: "返回较大值" },
                { name: "Max", kind: "method", sig: "(int a, int b)", ret: "int", doc: "返回较大值" },
                { name: "Clamp", kind: "method", sig: "(double value, double min, double max)", ret: "double", doc: "将值限制在 [min, max] 区间" },
                { name: "Clamp", kind: "method", sig: "(int value, int min, int max)", ret: "int", doc: "将值限制在 [min, max] 区间" },
                { name: "Floor", kind: "method", sig: "(double value)", ret: "double", doc: "向下取整" },
                { name: "Ceiling", kind: "method", sig: "(double value)", ret: "double", doc: "向上取整" },
                { name: "Round", kind: "method", sig: "(double value)", ret: "double", doc: "四舍五入" },
                { name: "Sqrt", kind: "method", sig: "(double value)", ret: "double", doc: "平方根" },
                { name: "Pow", kind: "method", sig: "(double x, double y)", ret: "double", doc: "幂运算 x^y" }
            ]
        },
        JsonValue: {
            doc: "Zan.Json DOM 解析、构建与序列化核心类型",
            members: [
                { name: "Parse", kind: "method", sig: "(string json)", ret: "JsonValue", doc: "严格解析 JSON 字符串" },
                { name: "ParseLenient", kind: "method", sig: "(string json)", ret: "JsonValue", doc: "宽容解析 JSON 字符串" },
                { name: "NewObject", kind: "method", sig: "()", ret: "JsonValue", doc: "新建空 JSON 对象" },
                { name: "NewArray", kind: "method", sig: "()", ret: "JsonValue", doc: "新建空 JSON 数组" },
                { name: "NewStr", kind: "method", sig: "(string value)", ret: "JsonValue", doc: "包装字符串为 JsonValue" },
                { name: "Get", kind: "method", sig: "(string key)", ret: "JsonValue", doc: "按字段名读取可空子节点" },
                { name: "Str", kind: "method", sig: "(string key, string fallback)", ret: "string", doc: "安全读取字符串字段" },
                { name: "Int", kind: "method", sig: "(string key, int fallback)", ret: "int", doc: "安全读取整型字段" },
                { name: "Bool", kind: "method", sig: "(string key, bool fallback)", ret: "bool", doc: "安全读取布尔字段" },
                { name: "PutStr", kind: "method", sig: "(string key, string val)", ret: "void", doc: "写入字符串属性" },
                { name: "PutInt", kind: "method", sig: "(string key, int val)", ret: "void", doc: "写入整型属性" },
                { name: "PutBool", kind: "method", sig: "(string key, bool val)", ret: "void", doc: "写入布尔属性" },
                { name: "Put", kind: "method", sig: "(string key, JsonValue child)", ret: "void", doc: "写入嵌套对象或数组属性" },
                { name: "Append", kind: "method", sig: "(JsonValue item)", ret: "void", doc: "向 JSON 数组末尾追加元素" },
                { name: "At", kind: "method", sig: "(int index)", ret: "JsonValue", doc: "按索引读取数组元素" },
                { name: "Count", kind: "method", sig: "()", ret: "int", doc: "获取数组或对象元素数量" },
                { name: "IsObject", kind: "method", sig: "()", ret: "bool", doc: "判断是否为 JSON 对象" },
                { name: "IsArray", kind: "method", sig: "()", ret: "bool", doc: "判断是否为 JSON 数组" },
                { name: "ToJson", kind: "method", sig: "()", ret: "string", doc: "序列化为 JSON 字符串" }
            ]
        },
        HttpClient: {
            doc: "Zan.Net.Http.Client 原生 HTTP/HTTPS 网络客户端",
            members: [
                { name: "CreateHttps", kind: "method", sig: "(string host, int port)", ret: "HttpClient", doc: "创建 TLS/HTTPS 客户端连接" },
                { name: "SetHeader", kind: "method", sig: "(string name, string value)", ret: "void", doc: "设置 HTTP 请求头" },
                { name: "SetTimeout", kind: "method", sig: "(int timeoutMs)", ret: "void", doc: "设置请求超时时间（毫秒）" },
                { name: "GetAsync", kind: "method", sig: "(string path)", ret: "Task<string>", doc: "异步发送 GET 请求并返回响应文本" },
                { name: "PostAsync", kind: "method", sig: "(string path, string body)", ret: "Task<string>", doc: "异步发送 POST 请求并返回响应文本" },
                { name: "Dispose", kind: "method", sig: "()", ret: "void", doc: "释放底层 Socket 连接资源" }
            ]
        },
        StringBuilder: {doc:"高性能可变字符串构建器"},
        Thread: {
            doc: "线程与并发控制工具",
            members: [
                { name: "Sleep", kind: "method", sig: "(int milliseconds)", ret: "void", doc: "当前线程休眠指定毫秒数" },
                { name: "Spawn", kind: "method", sig: "(Action work)", ret: "Thread", doc: "启动后台工作线程" }
            ]
        },
        string: {doc:"UTF-8 不可变字符串类型"},
        List: {doc:"泛型动态数组 List<T>"},
        Dictionary: {doc:"泛型哈希字典 Dictionary<TKey, TValue>"},

        // --- Zan.Gui Native Desktop UI Types ---
        Signal: {
            parameters: ["T"],
            doc: "Zan.Gui.Core.Binding 响应式状态容器 Signal<T>（与伴生 HTML {{SignalName}} 双向/单向自动同步）",
            members: [
                { name: "Get", kind: "method", sig: "()", ret: "T", doc: "读取当前响应式状态值" },
                { name: "Set", kind: "method", sig: "(T value)", ret: "void", doc: "更新状态值并自动局部刷新绑定的 UI 节点" },
                { name: "Value", kind: "property", type: "T", doc: "当前响应式状态值属性" }
            ]
        },
        Form: {
            doc: "Zan.Gui.Markup.Forms 声明式流式桌面主窗体（配合 [HtmlView(\"MainForm.html\")] 使用）",
            members: [
                { name: "Show", kind: "method", sig: "()", ret: "void", doc: "呈现原生流式窗口并进入 GUI 事件循环" },
                { name: "Close", kind: "method", sig: "()", ret: "void", doc: "关闭当前窗口" },
                { name: "Hide", kind: "method", sig: "()", ret: "void", doc: "隐藏窗口" },
                { name: "Title", kind: "property", type: "string", doc: "窗口标题栏文字" },
                { name: "Width", kind: "property", type: "int", doc: "窗口宽度" },
                { name: "Height", kind: "property", type: "int", doc: "窗口高度" },
                { name: "SetTitle", kind: "method", sig: "(string title)", ret: "void", doc: "更新窗口标题" },
                { name: "SetSize", kind: "method", sig: "(int width, int height)", ret: "void", doc: "调整窗口尺寸并触发流式重排" },
                { name: "Center", kind: "method", sig: "()", ret: "void", doc: "将窗口置于屏幕中央" },
                { name: "OnLoad", kind: "method", sig: "()", ret: "void", doc: "窗口视图初始化完成生命周期回调" }
            ]
        },
        App: {
            doc: "Zan.Gui 应用程序生命周期管理",
            members: [
                { name: "Run", kind: "method", sig: "(Form mainForm)", ret: "void", doc: "以指定主窗体启动 GUI 消息循环" },
                { name: "Exit", kind: "method", sig: "()", ret: "void", doc: "退出 GUI 应用" },
                { name: "Invoke", kind: "method", sig: "(Action uiWork)", ret: "void", doc: "安全切回 UI 主线程执行更新" }
            ]
        },
        Control: {
            doc: "Zan.Gui 所有可视化控件基类",
            members: CONTROL_BASE_MEMBERS
        },
        Label: {
            doc: "Zan.Gui 静态文本标签控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "FontSize", kind: "property", type: "int", doc: "字号（px）" },
                { name: "ForeColor", kind: "property", type: "string", doc: "文字前景色" }
            ])
        },
        Button: {
            doc: "Zan.Gui 交互按钮控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Variant", kind: "property", type: "string", doc: "按钮样式变体（primary / secondary / danger）" },
                { name: "Click", kind: "event", type: "Action", doc: "用户点击按钮时触发" }
            ])
        },
        TextBox: {
            doc: "Zan.Gui 单行/多行文本输入框控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Placeholder", kind: "property", type: "string", doc: "空值占位提示文本" },
                { name: "Multiline", kind: "property", type: "bool", doc: "是否启用多行编辑" },
                { name: "ReadOnly", kind: "property", type: "bool", doc: "是否为只读输入框" },
                { name: "PasswordChar", kind: "property", type: "bool", doc: "是否以密码掩码显示" },
                { name: "TextChanged", kind: "event", type: "Action<string>", doc: "输入文本变化时触发" }
            ])
        },
        CheckBox: {
            doc: "Zan.Gui 复选框控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Checked", kind: "property", type: "bool", doc: "当前是否勾选" },
                { name: "CheckedChanged", kind: "event", type: "Action<bool>", doc: "勾选状态切换时触发" }
            ])
        },
        Panel: {
            doc: "Zan.Gui 分组容器面板控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Title", kind: "property", type: "string", doc: "面板标题" },
                { name: "BackColor", kind: "property", type: "string", doc: "面板背景色" },
                { name: "Add", kind: "method", sig: "(Control child)", ret: "void", doc: "向面板添加子控件" }
            ])
        },
        ComboBox: {
            doc: "Zan.Gui 下拉选择框控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Items", kind: "property", type: "List<string>", doc: "下拉可选项列表" },
                { name: "SelectedIndex", kind: "property", type: "int", doc: "当前选中项索引" },
                { name: "SelectedItem", kind: "property", type: "string", doc: "当前选中项文本" },
                { name: "AddItem", kind: "method", sig: "(string item)", ret: "void", doc: "追加一个下拉选项" },
                { name: "SelectedIndexChanged", kind: "event", type: "Action<int>", doc: "选中项变更时触发" }
            ])
        },
        ListBox: {
            doc: "Zan.Gui 列表展示控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Items", kind: "property", type: "List<string>", doc: "列表条目集合" },
                { name: "SelectedIndex", kind: "property", type: "int", doc: "当前选中条目索引" },
                { name: "AddItem", kind: "method", sig: "(string item)", ret: "void", doc: "向列表追加一条数据" },
                { name: "Clear", kind: "method", sig: "()", ret: "void", doc: "清空列表条目" },
                { name: "SelectedIndexChanged", kind: "event", type: "Action<int>", doc: "选中行变化时触发" }
            ])
        },
        ProgressBar: {
            doc: "Zan.Gui 进度条控件",
            members: CONTROL_BASE_MEMBERS.concat([
                { name: "Minimum", kind: "property", type: "int", doc: "最小值（默认 0）" },
                { name: "Maximum", kind: "property", type: "int", doc: "最大值（默认 100）" },
                { name: "Value", kind: "property", type: "int", doc: "当前进度值" }
            ])
        }
    };


    window.ZanIntelliSenseCatalog = {
        ZAN_KEYWORDS,
        ZAN_PRIMITIVES,
        EN_TO_CN_ALIASES,
        ZAN_SNIPPETS,
        CONTROL_BASE_MEMBERS,
        TYPE_CATALOG
    };
})();
