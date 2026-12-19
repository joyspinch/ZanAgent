/**
 * ZanIntelliSense — Visual Studio C#-style instant IntelliSense for Zan Language.
 * Works immediately (zero cold-start wait) and merges cleanly with zan-lsp once warmed.
 */
(function () {
    "use strict";
    const { tokenize, genericSuffix, bindMethods, selectOverload, valueExpression, operatorType, groupedValue, literalType, typeRef, elementType, anglePair, hierarchy, specialize, scopedType, scopedMember } = window.ZanRelations;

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
        { label: "extern", detail: "外部函数声明", doc: "声明原生/FFI 外部实现" }
    ];

    const ZAN_PRIMITIVES = [
        "int", "long", "short", "byte", "sbyte", "uint", "ulong", "ushort",
        "float", "double", "decimal", "bool", "char", "string", "object",
        "int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64",
        "float32", "float64", "usize", "isize"
    ];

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

    // =========================================================================
    // 4. Lightweight Current-File Symbol & Type Analyzer
    // =========================================================================
    function normalizeBaseType(rawType) {
        if (!rawType) return "";
        let t = rawType.trim().replace(/\?$/, "").replace(/\[\]$/, "");
        const lt = t.indexOf("<");
        if (lt > 0) t = t.slice(0, lt);
        if (t === "String") return "string";
        return t;
    }

    const htmlViewControlsByFile = new Map();

    function parseHtmlControlIds(html, path) {
        // Match complete attribute values, so data-id and text like title='id="x"' never become fields.
        const controls = new Map(), duplicates = new Set();
        const tags = /<!--[\s\S]*?(?:-->|$)|<(?:script|style)\b[^>]*>[\s\S]*?(?:<\/(?:script|style)\s*>|$)|<([a-z][\w-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
        const attrs = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|[^\s>]+)/g;
        let line = 1, start = 0;
        for (const match of html.matchAll(tags)) {
            if (!match[1]) continue;
            for (const attr of match[2].matchAll(attrs)) {
                if (attr[1].toLowerCase() !== 'id') continue;
                const id = attr[2] ?? attr[3];
                if (!id || !/^[A-Za-z_]\w*$/.test(id)) break;
                if (controls.has(id)) { duplicates.add(id); break; }
                const offset = match.index + 1 + match[1].length + attr.index + attr[0].length - id.length - 1;
                for (let next; (next=html.indexOf('\n',start))>=0 && next<offset;) { start=next+1; line++; }
                controls.set(id,{id,tag:match[1].toLowerCase(),path,line,column:offset-start+1});
                break;
            }
        }
        for (const id of duplicates) controls.delete(id);
        return [...controls.values()];
    }

    function lookupHtmlViewControls(target, sourcePath) {
        if (!target || !sourcePath) return [];
        const parts = sourcePath.replace(/\\/g,'/').split('/').slice(0,-1);
        for (const part of target.replace(/\\/g,'/').split('/')) {
            if (part==='.' || !part) continue;
            if (part==='..') { if (!parts.length) return []; parts.pop(); }
            else parts.push(part);
        }
        const path = parts.join('/');
        if (htmlViewControlsByFile.has(path)) return htmlViewControlsByFile.get(path);
        const same = [...htmlViewControlsByFile.keys()].filter(k=>k.toLowerCase()===path.toLowerCase());
        return same.length===1 ? htmlViewControlsByFile.get(same[0]) : [];
    }

    function analyzeSource(sourceText, syntax, sourcePath) {
        const classes = new Map();
        const varTypes = new Map();
        const topSymbols = [];
        const defs = [];
        function declare(name, kind, owner, line, column, signature = "") {
            defs.push({ name, kind, owner, line: line + 1, column: column + 1, signature });
        }

        // Mask comments without shifting line/column offsets or stripping strings in attributes.
        const lines = (sourceText || "").replace(/@"(?:""|[^"])*"|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
            token => token.startsWith("/") ? token.replace(/[^\r\n]+/g, part => " ".repeat(part.length)) : token).split(/\r?\n/);
        let currentClass = null;
        let pendingHtmlView = "";

        const htmlViewAttrRe = /\[\s*HtmlView\s*\(\s*["']([^"']+)["']\s*\)\s*\]/;
        const classRe = /^\s*(?:(?:public|private|protected|internal|static|abstract|sealed|partial)\s+)*(?:class|struct|interface|enum)\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([A-Za-z_][A-Za-z0-9_<>]*))?/;
        const methodRe = /^\s*(?:(?:public|private|protected|internal)\s+)?(?:static\s+)?(?:virtual\s+|override\s+|abstract\s+|async\s+)?([A-Za-z_][A-Za-z0-9_<>\[\]\?]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/;
        const fieldRe = /^\s*(?:public|private|protected|internal)\s+(?:static\s+)?(?:readonly\s+|const\s+)?([A-Za-z_][A-Za-z0-9_<>\[\]\?]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|;|\{)/;
        const localDeclRe = /\b([A-Za-z_][A-Za-z0-9_<>\[\]\?]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\S.*?);/;
        const newExprRe = /\bnew\s+([A-Za-z_][A-Za-z0-9_<>\[\]]*)\s*\(/;
        const staticCreateRe = /\b([A-Za-z_][A-Za-z0-9_]*)\.Create\s*\(/;

        const controlKeywords = new Set(["if", "for", "foreach", "while", "switch", "catch", "return", "else", "using", "new"]);

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            // Masked comments can be hundreds of KB. Avoid scanning blank lines for
            // declarations and keep optional modifiers free of adjacent whitespace runs.
            if (!/\S/.test(line)) continue;

            const hv = htmlViewAttrRe.exec(line);
            if (hv && hv[1]) {
                pendingHtmlView = hv[1].trim();
            }

            const cm = classRe.exec(line);
            if (cm) {
                currentClass = cm[1];
                const keyword = /\b(class|struct|interface|enum)\s+/.exec(line);
                declare(currentClass, keyword[1], null, i, keyword.index + keyword[0].length);
                const baseType = cm[2] ? normalizeBaseType(cm[2]) : "";
                if (!classes.has(currentClass)) {
                    classes.set(currentClass, { members: [], baseType: baseType, htmlView: pendingHtmlView });
                } else {
                    const existingCls = classes.get(currentClass);
                    if (baseType && !existingCls.baseType) existingCls.baseType = baseType;
                    if (pendingHtmlView && !existingCls.htmlView) existingCls.htmlView = pendingHtmlView;
                }
                const clsObj = classes.get(currentClass);
                if (clsObj.htmlView) {
                    const ctrls = lookupHtmlViewControls(clsObj.htmlView,sourcePath);
                    ctrls.forEach((c) => {
                        varTypes.set(c.id, "Control");
                        if (!clsObj.members.some((m) => m.name === c.id)) {
                            clsObj.members.push({
                                name:c.id, path:c.path, line:c.line, column:c.column, htmlControl:true,
                                owner:currentClass, modifiers:[], kind:"field",
                                type: "Control",
                                doc: "[HtmlView] " + c.path + " · 第 " + c.line + " 行 · <" + c.tag + " id=\"" + c.id + "\"> 绑定控件"
                            });
                            topSymbols.push({ name: c.id, htmlOwner:currentClass, kind: "field", detail: "Control (<" + c.tag + "#" + c.id + ">)", type: "Control" });
                        }
                    });
                }
                if (clsObj.baseType && TYPE_CATALOG[clsObj.baseType] && !hasSourceCatalog(clsObj.baseType)) {
                    TYPE_CATALOG[clsObj.baseType].members.forEach((bm) => {
                        if (!clsObj.members.some((m) => m.name === bm.name)) {
                            clsObj.members.push(bm);
                        }
                    });
                }
                pendingHtmlView = "";
                topSymbols.push({ name: currentClass, kind: "class", detail: "当前文件类型" });
                continue;
            }

            const mm = methodRe.exec(line);
            if (mm && mm[2] !== currentClass && !controlKeywords.has(mm[1]) && !controlKeywords.has(mm[2])) {
                const retType = mm[1];
                const mName = mm[2];
                const paramsRaw = (mm[3] || "").trim();
                declare(mName, "method", currentClass, i, line.slice(0, line.indexOf("(")).lastIndexOf(mName), "(" + paramsRaw + ")");
                const member = {
                    name: mName, line: i + 1,
                    kind: "method",
                    sig: "(" + paramsRaw + ")",
                    ret: retType,
                    doc: (currentClass ? currentClass + "." : "") + mName + "(" + paramsRaw + ") -> " + retType
                };
                if (currentClass && classes.has(currentClass)) {
                    classes.get(currentClass).members.push(member);
                }
                topSymbols.push({ name: mName, kind: "method", detail: retType + " " + mName + "(" + paramsRaw + ")", type: retType });

                // Register parameter types for local completion
                if (paramsRaw) {
                    paramsRaw.split(",").forEach((p) => {
                        const parts = p.trim().split(/\s+/);
                        if (parts.length >= 2) {
                            const pName = parts[parts.length - 1];
                            const pType = normalizeBaseType(parts[parts.length - 2]);
                            if (/^[A-Za-z_]/.test(pName) && pType) {
                                varTypes.set(pName, pType);
                            }
                        }
                    });
                }
                continue;
            }

            const fm = fieldRe.exec(line);
            if (fm && !controlKeywords.has(fm[1]) && !controlKeywords.has(fm[2])) {
                const fType = normalizeBaseType(fm[1]);
                const fName = fm[2];
                const kind = fm[0].endsWith("{") ? "property" : "field";
                declare(fName, kind, currentClass, i, fm[0].lastIndexOf(fName));
                varTypes.set(fName, fType);
                if (currentClass && classes.has(currentClass)) {
                    classes.get(currentClass).members.push({
                        name: fName, line: i + 1,
                        kind, owner: currentClass, modifiers: fm[0].match(/\b(?:private|protected|public|internal|static|const)\b/g) || [],
                        type: fm[1],
                        doc: currentClass + (kind === "property" ? " 属性 (" : " 成员字段 (") + fm[1] + ")"
                    });
                }
                topSymbols.push({ name: fName, kind, detail: fm[1], type: fType });
                continue;
            }

            const lm = localDeclRe.exec(line);
            if (lm && !controlKeywords.has(lm[1]) && !controlKeywords.has(lm[2])) {
                let declaredType = lm[1];
                const varName = lm[2];
                const rhs = lm[3] || "";
                if (declaredType === "var") {
                    const nm = newExprRe.exec(rhs);
                    const sc = staticCreateRe.exec(rhs);
                    if (nm) declaredType = nm[1];
                    else if (sc) declaredType = sc[1];
                    else if (/^\s*"/.test(rhs)) declaredType = "string";
                    else if (/^\s*(true|false)\b/.test(rhs)) declaredType = "bool";
                    else if (/^\s*\d+\.\d+/.test(rhs)) declaredType = "double";
                    else if (/^\s*\d+/.test(rhs)) declaredType = "int";
                }
                const normType = normalizeBaseType(declaredType);
                if (normType && normType !== "var") {
                    varTypes.set(varName, normType);
                    topSymbols.push({ name: varName, kind: "variable", detail: declaredType, type: normType });
                }
            }
        }

        // Fill in compact and multiline declarations that the line-oriented catalog misses.
        const declared = new Set(defs.map(d => d.line + ":" + d.column));
        for (const type of syntax?.types || []) {
            if (!declared.has(type.line + ":" + type.column)) {
                const { name, kind, line, column } = type;
                defs.push({ name, kind, line, column, owner: null, signature: "" });
            }
            if (!classes.has(type.name)) classes.set(type.name, { members: [], baseType: type.parents[0] || "" });
            const cls = classes.get(type.name);
            cls.docs = type.docs;
            cls.declaration = type;
            cls.baseType = type.parents[0] || cls.baseType;
            const members = cls.members;
            cls.constructors ||= [];
            for (const field of type.fieldDefs) {
                if (declared.has(field.line + ":" + field.column)) {
                    const member = members.find(m => m.line === field.line && m.name === field.name);
                    if (member) Object.assign(member,{docs:field.docs,type:field.type,column:field.column,modifiers:field.modifiers});
                    continue;
                }
                const { name, kind, owner, line, column } = field;
                defs.push({ name, kind, owner, line, column, signature: "" });
                members.push(field);
            }
            for (const method of type.methods) {
                if (method.ctor) {
                    if (method.modifiers.includes("static")) continue;
                    cls.constructors.push({ ...method, sig: "(" + method.params.map(p => p.label).join(", ") + ")" });
                    continue;
                }
                if (declared.has(method.line + ":" + method.column)) {
                    const member = members.find(m => m.line === method.line && m.name === method.name);
                    if (member) Object.assign(member, { params: method.params, ret: method.ret, column: method.column, docs: method.docs, owner: type.name, modifiers: method.modifiers, sig:'('+method.params.map(p=>p.label).join(', ')+')' });
                    continue;
                }
                const sig = genericSuffix(method.parameters) + "(" + method.params.map(p => p.label).join(", ") + ")";
                const { name, kind, line, column, owner, ret } = method;
                defs.push({ name, kind, owner, line, column, signature: sig });
                members.push({ name, kind, ret, sig, owner, line, column, parameters:method.parameters, modifiers: method.modifiers, params: method.params, docs: method.docs, doc: owner + "." + name + sig });
            }
        }
        return { classes, varTypes, topSymbols, defs, syntax };
    }

    const workspaceIndex = new Map(), htmlSources = new Map(), classFiles = new Map();

    // Publish one complete SDK snapshot. A partial download must never make a
    // conflicting name look unique. SDK declarations do not enter the project graph.
    const sdkKey = path => path.replace(/\\/g,'/').toLowerCase();
    let standardLibrary, sdk = {files:new Map(),delegates:new Map(),types:new Map(),namespaces:new Set(),byNamespace:new Map()};
    let packages = [], availablePackages = new Set();
    const packageFallback = new Map([
        ['JsonValue','Zan.Json'],['HttpClient','Zan.Net'],['Form','Zan.Gui.Markup'],
        ...'Signal App Control Label Button TextBox CheckBox Panel ComboBox ListBox ProgressBar'.split(' ').map(name=>[name,'Zan.Gui'])
    ]);
    const hasSourceCatalog = name => sdk.types.has(name) || availablePackages.has(packageFallback.get(name));

    function rebuildLibraryIndex() {
        const files=new Map(),delegates=new Map(),types=new Map(),namespaces=new Set(),byNamespace=new Map();
        for (const library of [standardLibrary,...packages]) {
            if (!library) continue;
            for (const [key,file] of library.files) files.set(key,file);
            for (const d of library.delegates || []) {
                if (!delegates.has(d.name)) delegates.set(d.name,[]);
                delegates.get(d.name).push(d);
            }
            for (const [name,entries] of library.types) {
                if (!types.has(name)) types.set(name,[]);
                types.get(name).push(...entries);
                for (const {namespace} of entries) {
                    if (namespace) namespaces.add(namespace);
                    if (!byNamespace.has(namespace)) byNamespace.set(namespace,new Set());
                    byNamespace.get(namespace).add(name);
                }
            }
        }
        sdk={files,delegates,types,namespaces,byNamespace};
        catalogRevision++;
        window.ZanRelations?.librariesChanged?.();
    }

    function setPackageIndexes(names,indexes) {
        availablePackages = new Set(names);
        packages = Array.from(indexes);
        rebuildLibraryIndex();
    }

    function workspaceImports() {
        const imports=new Set();
        for (const entry of workspaceIndex.values()) {
            if (entry.namespace) imports.add(entry.namespace);
            for (const item of entry.imports || []) imports.add(item.name);
        }
        return imports;
    }

    function visibleLibraryNames(meta) {
        const names=new Set();
        for (const ns of ['',meta.namespace,...meta.imports.map(u=>u.name)]) {
            for (const name of sdk.byNamespace.get(ns) || []) names.add(name);
        }
        return names;
    }

    // Blank inactive lines, retaining UTF-16 offsets, CRLF and the original file for F12.
    // Only evaluate the simple flag expressions used by the desktop standard library.
    function sdkSourceForHost(source,host) {
        if (!host || !source.includes('#if')) return source;
        const [os,arch] = host.toUpperCase().split('-');
        const cpu = arch==='X64' ? 'X86_64' : arch;
        const flags = new Set([os,cpu,'ARCH_'+cpu]);
        if (os==='MACOS') flags.add('APPLE');
        const stack = [];
        let active = true;
        return source.replace(/[^\r\n]+/g,line=>{
            const directive = /^\s*#(if|elif|else|endif)\b(.*)$/.exec(line);
            if (directive) {
                const [,kind,expr] = directive;
                if (kind==='if') stack.push({parent:active,taken:false});
                const frame = stack.at(-1);
                if (!frame) return ' '.repeat(line.length);
                if (kind==='endif') active = stack.pop().parent;
                else {
                    const condition = expr.split('//')[0].replace(/\s/g,'');
                    if (kind!=='else' && !/^!?\w+(?:(?:&&|\|\|)!?\w+)*$/.test(condition)) frame.taken=true;
                    active = frame.parent && !frame.taken && (kind==='else' || condition.split('||').some(group=>
                        group.split('&&').every(term=>term.startsWith('!') ? !flags.has(term.slice(1)) : flags.has(term))));
                    frame.taken ||= active;
                }
            }
            return !directive && active ? line : ' '.repeat(line.length);
        });
    }

    function createSdkIndex(host,packageName='') {
        const files = new Map(), types = new Map(), delegates=[];
        let members = 0, declarations = 0;
        function add(path,source) {
            if (files.has(sdkKey(path))) return;
            const syntax = window.ZanRelations.parseDeclarations(path,sdkSourceForHost(source,host));
            files.set(sdkKey(path),{path,source,packageName,meta:syntax.meta});
            for (const d of syntax.delegates) if (!d.owner && d.public) delegates.push(d);
            for (const type of syntax.types) {
                if (!type.modifiers.includes('public')) continue;
                const {name,namespace} = type;
                if (!types.has(name)) types.set(name,[]);
                const entries = types.get(name);
                const partial = type.modifiers.includes('partial');
                let entry = partial && entries.find(e=>e.namespace===namespace && e.partial &&
                    e.cls.declaration.parameters.join()===type.parameters.join());
                if (!entry) {
                    const cls = {members:[],constructors:[],hidden:new Set()};
                    entry = {path,namespace,partial,cls,sdk:true,packageName};
                    entries.push(entry);
                    declarations++;
                }
                const cls = entry.cls;
                if (!cls.declaration || path.endsWith('/'+name+'.zan')) {
                    entry.path = path;
                    cls.declaration = type;
                    cls.docs = type.docs;
                    cls.meta = syntax.meta;
                }
                for (const m of [...type.fieldDefs,...type.methods]) {
                    if (!m.modifiers.includes('public') && (type.kind!=='interface' ||
                        m.modifiers.some(x=>['private','protected','internal'].includes(x)))) {
                        cls.hidden.add(m.name);
                        continue;
                    }
                    if (m.ctor && m.modifiers.includes('static')) continue;
                    if (m.params) m.sig = genericSuffix(m.parameters)+'(' + m.params.map(p=>p.label).join(', ') + ')';
                    m.sdk = true;
                    (m.ctor ? cls.constructors : cls.members).push(m);
                    members++;
                }
            }
        }
        const snapshot=()=>({packageName,files,types,delegates,stats:{files:files.size,types:declarations,members}});
        return {add,snapshot,publish() {
            standardLibrary = snapshot();
            rebuildLibraryIndex();
            return standardLibrary.stats;
        }};
    }

    function visibleIn(namespace,meta) {
        return !namespace || namespace===meta?.namespace || meta?.imports.some(u=>u.name===namespace);
    }

    function sdkClass(name,analysis,meta=analysis.syntax.meta) {
        const entries = sdk.types.get(name);
        if (!entries) return null;
        if (meta===analysis.syntax.meta && (analysis.classes.has(name) ||
            [...(classFiles.get(name) || [])].some(entry=>visibleIn(entry.namespace,meta)))) return null;
        const same = entries.filter(e=>e.namespace===meta.namespace);
        const candidates = same.length ? same : entries.filter(e=>visibleIn(e.namespace,meta));
        return candidates.length===1 ? candidates[0] : null;
    }

    // Parse the compiler's public signatures once. Their virtual documents are
    // independent of SDK/package refreshes and never enter workspace indexing.
    const intrinsicNames=new Map([['string','String'],['int','Int32'],['long','Int64'],['double','Double'],['bool','Boolean']]);
    const builtins = (()=>{
        const index=createSdkIndex('', '编译器内建');
        for (const source of window.ZanBuiltinSignatures) {
            const name=/public (?:static )?class (\w+)/.exec(source)[1];
            index.add(`zan-builtin:/${name}.zan`,source);
        }
        const snapshot=index.snapshot();
        const docs={
            Console:{WriteLine:'输出到控制台并换行',Write:'输出到控制台',ReadLine:'读取一行文本',Clear:'清空控制台'},
            Convert:{ToInt32:'转换为 int',ToInt64:'转换为 long',ToDouble:'转换为 double',ToString:'转换为字符串'},
            Queue:{Enqueue:'添加到队尾',Dequeue:'取出队首元素',Peek:'查看队首元素'},
            Stack:{Push:'将元素压入栈顶',Pop:'取出栈顶元素',Peek:'查看栈顶元素'},
            String:{Length:'字符串长度',Contains:'判断是否包含指定子串或字符',StartsWith:'判断是否以指定前缀开头',EndsWith:'判断是否以指定后缀结尾',
                IndexOf:'查找首次出现的索引，未找到返回 -1',LastIndexOf:'查找最后出现的索引，未找到返回 -1',Substring:'从指定位置截取子串',
                Replace:'替换所有匹配项',Trim:'移除首尾空白或指定字符',TrimStart:'移除开头的空白字符',TrimEnd:'移除末尾的空白字符',
                ToLower:'转为小写',ToUpper:'转为大写',Split:'按分隔符拆分为字符串列表',Join:'用分隔符连接字符串列表或数组'},
            StringBuilder:{Append:'追加内容并返回当前构建器',AppendLine:'追加内容及换行并返回当前构建器',
                Clear:'清空缓冲区',Length:'当前长度',ToString:'导出最终字符串'},
            List:{Count:'当前元素数量',Add:'向末尾添加一个元素',AddRange:'将列表或数组中的元素追加到末尾',Remove:'移除首个匹配元素',
                RemoveAt:'按索引移除元素',Contains:'检查是否包含指定元素',Clear:'清空所有元素',Sort:'原地排序',ToArray:'将元素复制到新数组'},
            Dictionary:{Count:'键值对数量',Add:'插入键值对',ContainsKey:'检查键是否存在',Remove:'按键移除条目',Clear:'清空字典',
                Keys:'所有键的集合',Values:'所有值的集合',TryAdd:'键不存在时添加，返回是否添加成功',TryGetValue:'按键查找，通过 out 参数返回值，返回是否找到'}
        };
        for (const file of snapshot.files.values()) file.builtin=true;
        for (const [name,[entry]] of snapshot.types) {
            entry.builtin=true;
            const cls=entry.cls;
            const key=name==='String'?'string':name;
            const catalog=TYPE_CATALOG[key] ??= {doc:'Zan 编译器内建类型 '+name};
            catalog.members=cls.members;
            for (const m of [...cls.members,...cls.constructors]) m.builtin=true;
            const help=docs[name] || {Parse:'解析字符串',TryParse:'尝试解析字符串并写入结果',ToString:'转换为字符串'};
            for (const m of cls.members) m.doc=help[m.name];
        }
        return snapshot;
    })();
    function builtinClass(name) {
        if (hasSourceCatalog(name)) return null;
        return builtins.types.get(intrinsicNames.get(name) || name)?.[0];
    }
    function libraryType(name,meta) {
        return sdkClass(name,{syntax:{meta},classes:new Map()}) || builtinClass(name);
    }

    // Resolve from the API declaration's imports, never the consumer's imports.
    function sdkDelegate(raw,meta) {
        const ref=typeRef(raw);
        if (!meta || !ref || ref.args.length || sdk.types.has(ref.name)) return null;
        const all=(sdk.delegates.get(ref.name) || []).filter(d=>!d.parameters.length);
        const same=all.filter(d=>d.namespace===meta.namespace);
        const choices=same.length ? same : all.filter(d=>visibleIn(d.namespace,meta));
        return choices.length===1 ? choices[0] : null;
    }
    function parameterDelegate(m,i,analysis) {
        const raw=m.params[i]?.type;
        if (m.sdk) return sdkDelegate(raw,sdk.files.get(sdkKey(m.path))?.meta);
        if (!raw || !analysis) return null;
        return window.ZanRelations.delegateFor(raw,m.owner,m.path || analysis.syntax,analysis.path);
    }

    function uniqueLibraryType(name,meta) {
        return sdk.types.get(name)?.length>1 ? null : libraryType(name,meta);
    }
    function libraryMembers(raw,meta) {
        const ref=typeRef(raw);
        if (!ref) return null;
        const entry=libraryType(ref.name,meta);
        if (!entry || entry.cls.declaration.parameters.length!==ref.args.length) return null;
        return resolveMembersForIdentifier(raw,{syntax:{meta},classes:new Map()});
    }

    function forgetClasses(entry) {
        if (!entry) return;
        for (const name of entry.classes.keys()) {
            const files = classFiles.get(name);
            files.delete(entry);
            if (!files.size) classFiles.delete(name);
        }
    }

    // Digest and text share a lifetime. Editing, eviction or switching workspaces
    // must never let the server validate a different buffer with an old digest.
    function indexedSource(path) {
        return /\.html?$/i.test(path) ? htmlSources.get(path) : workspaceIndex.get(path);
    }

    function indexWorkspaceFile(filePath, sourceText, digest) {
        if (!filePath || typeof sourceText !== "string") return;
        const normPath = String(filePath).replace(/\\/g, "/");
        if (/\.html?$/i.test(normPath)) {
            const previous = htmlSources.get(normPath);
            if (previous?.source === sourceText) {
                if (digest) previous.digest = digest;
                return;
            }
            htmlSources.set(normPath, {source:sourceText,digest});
            catalogRevision++;
            htmlViewControlsByFile.set(normPath, parseHtmlControlIds(sourceText,normPath));
            return;
        }
        const previous = workspaceIndex.get(normPath);
        if (previous?.source === sourceText) {
            if (digest) previous.digest = digest;
            else digest = previous.digest;
        }
        if (previous?.source === sourceText && previous.catalogRevision === catalogRevision &&
            window.ZanRelations?.sourceOf(normPath) === sourceText) return;
        const parsed = analyzeSource(sourceText, window.ZanRelations?.update(normPath, sourceText),normPath);
        const defs = parsed.defs.map(d => ({ ...d, path: normPath }));
        const entry = { path: normPath, target:parsed.syntax?.meta.target, namespace: parsed.syntax?.meta.namespace, imports:parsed.syntax?.meta.imports, classes: parsed.classes, defs, source:sourceText, digest, catalogRevision };
        entry.search = searchDeclarations(parsed.syntax, normPath);
        forgetClasses(previous);
        workspaceIndex.set(normPath, entry);
        for (const name of entry.classes.keys()) {
            if (!classFiles.has(name)) classFiles.set(name, new Set());
            classFiles.get(name).add(entry);
        }
    }

    // Use the lexical declarations, not the line-based completion fallbacks. The latter
    // also see incomplete lines and can mistake text in verbatim strings for members.
    function searchDeclarations(syntax, path) {
        const rows = [], namespace = syntax.meta.namespace;
        function add(symbol, kind = symbol.kind, ownerGeneric = '') {
            const {name, owner, line, column, offset, params, parameters} = symbol;
            const plain = [namespace,owner,name].filter(Boolean).join('.');
            const qualified = ownerGeneric ? [namespace,owner+ownerGeneric,name].filter(Boolean).join('.') : plain;
            const generic = parameters?.length ? '<'+parameters.join(', ')+'>' : '';
            const signature = generic + (params ? '('+params.map(p=>p.label).join(', ')+')' : '');
            const types = params && '('+params.map(p=>p.type).join(', ')+')';
            const group = kind==='constructor' ? 'method' : ['method','property','field'].includes(kind) ? kind : 'type';
            const identity = [kind,qualified,ownerGeneric,generic,types].join('|');
            const item = {path, name, namespace, owner:owner || null, kind, group, qualified, signature,
                type:kind==='constructor' ? '' : symbol.ret || symbol.type || '', line, column, offset, identity};
            rows.push({item, ownerGeneric, full:plain.toLowerCase(), simple:name.toLowerCase(),
                initials:name.replace(/[^A-Z0-9]/g,'').toLowerCase(), generic:compact(generic),
                types:params && compact(types), labels:params && compact(signature.slice(generic.length))});
        }
        const parameters=new Map();
        for (const type of syntax.types) {
            add(type);
            const generic=type.parameters.length ? '<'+type.parameters.join(',')+'>' : '';
            if (generic) parameters.set(type.name,generic);
            for (const field of type.fieldDefs) add(field,field.kind,generic);
            for (const method of type.methods) add(method,method.ctor ? 'constructor' : 'method',generic);
        }
        for (const d of syntax.delegates) add(d,'delegate',parameters.get(d.owner));
        for (const d of syntax.searchOnly) add(d,d.kind,parameters.get(d.owner));
        const seen=new Map();
        for (const {item} of rows) {
            const previous=seen.get(item.identity);
            if (previous) item.ambiguous=previous.ambiguous=true;
            seen.set(item.identity,item);
        }
        return rows.sort((a,b)=>a.item.offset-b.item.offset);
    }

    function compact(value) {
        return value.trim().toLowerCase().replace(/\s*([<>,.()\[\]?])\s*/g,'$1').replace(/\s+/g,' ');
    }

    function searchSymbols(query, limit = 80, group = '') {
        const term=compact(query), paren=term.indexOf('(');
        const prefix=paren<0 ? term : term.slice(0,paren);
        const ownerGeneric=prefix.match(/<[^<>]+>(?=\.)/)?.[0];
        const head=ownerGeneric ? prefix.replace(ownerGeneric,'') : prefix;
        const angle=head.indexOf('<'), q=angle<0 ? head : head.slice(0,angle);
        const generic=angle<0 ? '' : head.slice(angle), args=paren<0 ? '' : term.slice(paren);
        const exact=args.endsWith(')'), qualified=q.includes('.');
        const matches=[];
        for (const entry of workspaceIndex.values()) {
            for (const row of entry.search) {
                const {item,full,simple}=row;
                if (group && item.group!==group) continue;
                if (ownerGeneric && row.ownerGeneric.toLowerCase()!==ownerGeneric) continue;
                if (generic && !row.generic.startsWith(generic)) continue;
                if (args && !(exact ? row.types===args || row.labels===args :
                    row.types?.startsWith(args) || row.labels?.startsWith(args))) continue;
                let rank;
                if (qualified && full===q) rank=-2;
                else if (!q || simple===q || full===q || full.endsWith('.'+q)) rank=0;
                else if (item.kind==='constructor' && args && (full.slice(0,-simple.length-1)===q || item.owner.toLowerCase()===q)) rank=1;
                else if (exact) continue;
                else if (simple.startsWith(q)) rank=2;
                else if (qualified && (full.startsWith(q) || full.includes('.'+q))) rank=3;
                else if (simple.includes(q)) rank=4;
                else if (row.initials.startsWith(q)) rank=5;
                else if (!qualified && full.includes(q)) rank=6;
                else continue;
                const exactCase=rank<=0 && (item.name===query || item.qualified===query || item.qualified.endsWith('.'+query));
                matches.push({rank:exactCase?rank-1:rank,item});
            }
        }
        return matches.sort((a,b)=>a.rank-b.rank || a.item.qualified.localeCompare(b.item.qualified) ||
            a.item.path.localeCompare(b.item.path) || a.item.offset-b.item.offset).slice(0,limit).map(m=>m.item);
    }

    // A delayed disk read may have moved a declaration. Only relocate across
    // snapshots if both the original and current signature identify a single row.
    function resolveSearchSymbol(item) {
        const rows=workspaceIndex.get(item.path)?.search;
        if (!rows) return null;
        const same=rows.filter(r=>r.item.identity===item.identity);
        return same.find(r=>r.item===item)?.item || (same.length===1 && !item.ambiguous ? same[0].item : null);
    }

    function removeWorkspaceFile(filePath) {
        if (!filePath) return;
        const norm = String(filePath).replace(/\\/g, "/");
        forgetClasses(workspaceIndex.get(norm));
        workspaceIndex.delete(norm);
        window.ZanRelations?.remove(norm);
        htmlSources.delete(norm);
        if (htmlViewControlsByFile.delete(norm)) catalogRevision++;
    }

    function retainWorkspaceFiles(paths) {
        const keep = new Set(paths.map(p => p.replace(/\\/g, '/')));
        for (const index of [workspaceIndex, htmlSources]) {
            for (const path of index.keys()) if (!keep.has(path)) removeWorkspaceFile(path);
        }
    }

    function clearWorkspaceIndex() {
        htmlSources.clear();
        workspaceIndex.clear();
        classFiles.clear();
        window.ZanRelations?.clear();
        htmlViewControlsByFile.clear();
        catalogRevision++;
    }

    function workspaceClass(entry,name) {
        if (entry.catalogRevision!==catalogRevision && (entry.source.includes('HtmlView') ||
            [...entry.classes.values()].some(c=>hasSourceCatalog(c.baseType)))) {
            entry.classes = analyzeSource(entry.source,window.ZanRelations.update(entry.path,entry.source),entry.path).classes;
            entry.catalogRevision = catalogRevision;
        }
        return {cls:entry.classes.get(name),path:entry.path,meta:entry};
    }

    function findWorkspaceClass(typeName, analysis) {
        if (!typeName) return null;
        const meta = analysis?.syntax?.meta;
        const dot = typeName.lastIndexOf('.');
        const namespace = dot < 0 ? null : typeName.slice(0,dot);
        if (namespace) typeName = typeName.slice(dot+1);
        let best = null, score = -1, ambiguous = false;
        for (const entry of classFiles.get(typeName) || []) {
            if (namespace && entry.namespace !== namespace) continue;
            const type=entry.classes.get(typeName).declaration;
            if (!window.ZanRelations.inPartialTarget(type,meta)) continue;
            const parts=window.ZanRelations.classParts(type);
            if (parts && (parts[0]!==type || (!namespace && !visibleIn(type.namespace,meta)))) continue;
            const priority = entry.namespace === meta?.namespace ? 3 : !entry.namespace ? 2 : meta?.imports.some(u => u.name === entry.namespace) ? 1 : 0;
            if (priority === score) ambiguous = true;
            if (priority <= score) continue;
            best = workspaceClass(entry,typeName);
            score = priority;
            ambiguous = false;
        }
        return ambiguous ? null : best;
    }

    function findDefinition(symbolName, ownerType, meta) {
        if (!symbolName) return [];
        const exact = [];
        const fallback = [];
        for (const entry of workspaceIndex.values()) {
            for (const d of entry.defs) {
                if (d.name !== symbolName) continue;
                if (meta && !window.ZanRelations.inPartialTarget(entry.classes.get(d.owner || d.name)?.declaration,meta)) continue;
                if (ownerType && d.owner === ownerType) exact.push(d);
                else if (!ownerType && !d.owner) exact.push(d);
                else fallback.push(d);
            }
        }
        return exact.length ? exact : fallback;
    }

    function canAccess(member, analysis, staticOnly, declaringType) {
        const mods = member.modifiers;
        if (!mods) return true;
        if (staticOnly != null && staticOnly !== (mods.includes("static") || mods.includes("const"))) return false;
        if (analysis.owner?.name === member.owner &&
            (!declaringType || declaringType.namespace === analysis.owner?.namespace)) return true;
        if (mods.includes("private")) return false;
        if (!mods.includes("protected")) return true;
        let base = (window.ZanRelations.classParts(analysis.owner)?.[0] || analysis.owner)?.parents[0];
        const seen = new Set();
        while (base && !seen.has(base)) {
            if (base === member.owner) return true;
            seen.add(base);
            base = (analysis.classes.get(base) || findWorkspaceClass(base, analysis)?.cls)?.baseType;
        }
        return false;
    }

    function getClassInFile(name,meta) {
        const context={syntax:{meta},classes:meta.classes};
        return sdkClass(name,context) || findWorkspaceClass(name,context);
    }

    function resolveMembersForIdentifier(ident, analysis, staticOnly) {
        const ref = typeRef(ident);
        if (!ref) return null;
        const name = ref.name === "String" && !analysis.classes.has("String") && !classFiles.has("String") && !hasSourceCatalog("String") ? "string" : ref.name;
        const typeName = ref.args.length ? `${name}<${ref.args.join(", ")}>` : name;
        if (name === "this") return null;
        const getClass = key => {
            const local=analysis.classes.get(key);
            if (local && !window.ZanRelations.classParts(local.declaration)) return {cls:local};
            return sdkClass(key,analysis) || findWorkspaceClass(key,analysis);
        };
        const origin = getClass(name) || (classFiles.has(name) ? null : builtinClass(name));
        // Project declarations such as class App can shadow SDK catalog names.
        // Do not substitute an unrelated class from an unimported namespace.
        const ns=origin?.cls.declaration?.namespace;
        const visible=origin && (name.includes('.') || visibleIn(ns,analysis.syntax.meta));
        if (!visible && (hasSourceCatalog(name) || builtinClass(name))) return null;
        if (!visible && Object.hasOwn(TYPE_CATALOG, name)) {
            if (TYPE_CATALOG[name].staticOnly && staticOnly===false) return null;
            const {members,parameters = []} = TYPE_CATALOG[name];
            if (!ref.args.length) return {typeName, members};
            if (parameters.length !== ref.args.length) return null;
            const bindings = new Map(parameters.map((param,i)=>[param,ref.args[i]]));
            return {typeName, members:members.map(m=>specialize(m,bindings))};
        }
        if (!origin) return null;
        const {cls,path} = origin;
        const sources = new Map([[cls.declaration,origin]]);
        const tree = cls.declaration && hierarchy(cls.declaration,ref.args,(key,parent)=>{
            const from = sources.get(parent);
            const base = from?.sdk ? sdkClass(key,analysis,from.cls.meta) :
                from?.meta ? getClassInFile(key,from.meta) : getClass(key);
            if (base?.cls.declaration) sources.set(base.cls.declaration,base);
            return base?.cls.declaration;
        },(arg,parent)=>scopedType(arg,sources.get(parent)?.meta,analysis.syntax.meta,parent));
        const entries = tree?.entries || [{type:{name},bindings:new Map(),depth:0}];
        if (!entries.length) return null;
        const members = [], constructors = [], hidden = new Set();
        function collect(entry,source,part=false) {
            for (const item of source.cls.hidden || []) hidden.add(item);
            const bind = m => {
                const member = specialize(scopedMember(m,entry.type,source.meta,analysis.syntax.meta),entry.bindings);
                if (member.builtin) return {...member,owner:intrinsicNames.has(name) && name!=='string' ? source.cls.declaration.name : typeName,depth:entry.depth,doc:m.doc};
                return {...member,path:member.htmlControl || member.sdk ? member.path : source.path || member.path,depth:entry.depth};
            };
            for (const member of source.cls.members) {
                // Only lexical declarations acquire a column in analyzeSource.
                // Don't export a line-only guess (e.g. text in a verbatim string).
                if (part && member.line && !member.column && !member.htmlControl) continue;
                if (canAccess(member,analysis,staticOnly,entry.type)) members.push(bind(member));
                else hidden.add(member.name);
            }
            if (!entry.depth) for (const ctor of source.cls.constructors || []) {
                if (canAccess(ctor,analysis,undefined,entry.type)) constructors.push(bind(ctor));
            }
        }
        // Resolve each part's imports before specializing the receiver. The
        // shared hierarchy supplies visibility, never a replacement path.
        let split=false;
        for (const entry of entries.sort((a,b)=>a.depth-b.depth)) {
            const parts=window.ZanRelations.classParts(entry.type);
            if (!parts) collect(entry,sources.get(entry.type) || origin);
            else for (const part of parts) {
                const file=workspaceIndex.get(part.path);
                if (file?.classes.get(part.name)?.declaration!==part) return null;
                collect(entry,workspaceClass(file,part.name),true);
                split=true;
            }
        }
        // System.Convert is split between SDK encoding helpers and compiler
        // intrinsics. Keep physical SDK methods authoritative on duplicates.
        if (origin.sdk && name==='Convert' && origin.namespace==='System' && !origin.packageName && staticOnly!==false) {
            const intrinsic=builtins.types.get(name)?.[0];
            for (const m of intrinsic?.cls.members || []) {
                if (canAccess(m,analysis,staticOnly) && !hidden.has(m.name) &&
                    !members.some(other=>other.name===m.name && other.signature===m.signature)) members.push({...m,depth:0});
            }
        }
        return { typeName, path, members, constructors, hidden, split, sdk:origin.sdk, builtin:origin.builtin,
            complete:tree?.complete && !split && !cls.declaration.partialHeader };
    }

    const modelCache = new WeakMap(), modelPaths = new WeakMap();
    let catalogRevision = 0;
    function modelAnalysis(model, path) {
        const version = model.getVersionId?.();
        if (path) modelPaths.set(model,path);
        path = modelPaths.get(model);
        let cached = modelCache.get(model);
        const revision=path && window.ZanRelations.revisionOf(path);
        if (!version || cached?.version !== version || cached.path !== path || cached.catalogRevision !== catalogRevision ||
            cached.revision!==revision) {
            const source = model.getValue();
            cached = { version, path, revision, catalogRevision, result: analyzeSource(source, window.ZanRelations?.analyze(source, path), path) };
            modelCache.set(model, cached);
        }
        return cached.result;
    }

    function scopedVariableTypes(result, scope) {
        const varTypes = new Map();
        for (const member of result.classes.get(scope.owner.name)?.members || []) {
            if (member.kind === "field" || member.kind === "property") varTypes.set(member.name, member.type);
        }
        for (const [name, type] of scope.owner.fields) varTypes.set(name, type);
        for (const [name, binding] of scope.bindings) varTypes.set(name, binding.type);
        return varTypes;
    }

    function analyzeModel(model, position) {
        const result = modelAnalysis(model);
        const scope = result.syntax && window.ZanRelations.scopeAt(result.syntax, position);
        if (!scope) return result;
        const varTypes = scopedVariableTypes(result, scope);
        const topSymbols = result.topSymbols.filter(s => s.kind !== "variable" && !scope.bindings.has(s.name));
        for (const [name, binding] of scope.bindings) {
            // Resolve factory expressions only when the user queries their result.
            const value = binding.type;
            topSymbols.push({ name, kind: "variable", detail: value?.expression ? "var" : value || "var" });
        }
        return { ...result, path:modelPaths.get(model), varTypes, topSymbols, owner: scope.owner, scope };
    }

    function resolveTypedReceiver(type, analysis, staticOnly = false) {
        if (!type) return null;
        type = type.replace(/\?$/, "");
        if (type==='byte[]' && !staticOnly && builtinClass('ByteArray') && !classFiles.has('ByteArray') && !analysis.classes.has('ByteArray')) {
            const view=resolveMembersForIdentifier('ByteArray',analysis,false);
            if (view?.builtin) return {...view,typeName:type,members:[{name:'Length',kind:'property',type:'int',doc:'数组长度'},...view.members]};
        }
        if (type.endsWith("[]")) return { typeName: type, members: [
            { name: "Length", kind: "property", type: "int", doc: "数组长度" }
        ] };
        return resolveMembersForIdentifier(type, analysis, staticOnly);
    }

    function siblingField(name,analysis) {
        const parts=window.ZanRelations.classParts(analysis.owner);
        const part=parts?.find(t=>t!==analysis.owner && t.fields.has(name));
        return part && scopedType(part.fields.get(name),workspaceIndex.get(part.path),analysis.syntax.meta,part);
    }

    function variableType(name, analysis, depth = 0, overload) {
        if (!analysis.varTypes.has(name)) return siblingField(name,analysis);
        const type = analysis.varTypes.get(name);
        if (!type?.expression) return type;
        if (depth > 10) return null;
        analysis.varTypes.set(name, null);
        const tokens=tokenize('',type.expression);
        // A deferred initializer sees the bindings just before its declaration.
        // Reuse the cursor's scope unless a name in the expression has since been rebound.
        let context = analysis;
        const binding = analysis.scope?.bindings.get(name);
        if (binding && tokens.text.some(word => analysis.scope.bindings.get(word)?.start.offset >= binding.start.offset)) {
            const {line,column} = binding.declaration;
            const scope = window.ZanRelations.scopeAt(analysis.syntax,{lineNumber:line,column:column-1});
            if (scope) context = {...analysis,scope,varTypes:scopedVariableTypes(analysis,scope),requireKnownType:true};
        }
        const inferred = valueType(tokens,0,tokens.text.length,context,depth+1,type.call!=null ? overload : null) || (!context.requireKnownType && /^([A-Za-z_]\w*)\.Create\(/.exec(type.expression)?.[1]) || null;
        analysis.varTypes.set(name, inferred);
        return inferred;
    }

    function valueType(tokens,start,end,analysis,depth=0,overload) {
        if (depth>10) return null;
        const {text}=tokens;
        if (end===start+2 && ['out','ref','in'].includes(text[start])) {
            const type=variableType(text[start+1],analysis,depth);
            return type ? text[start]+' '+type : null;
        }
        return valueExpression(tokens,start,end,(a,b)=>{
            if (b===a+1) return literalType(text[a]) || variableType(text[a],analysis,depth) || null;
            if (b===a+3 && text[a]==='this' && text[a+1]==='.') {
                return analysis.owner?.fields.get(text[a+2]) || siblingField(text[a+2],analysis) || null;
            }
            return receiver(tokens.render(a,b)+'.',analysis,depth+1,a===start && b===end ? overload : null)?.rawType || null;
        },(op,left,right,condition)=>operatorType(op,left,right,condition,name=>{
            const cls=analysis.classes.get(name) || findWorkspaceClass(name,analysis)?.cls || libraryType(name,analysis.syntax.meta)?.cls;
            return cls?.declaration?.kind==='class' && visibleIn(cls.declaration.namespace,analysis.syntax.meta);
        }));
    }

    function argumentsOf(tokens, start, end, analysis, depth = 0) {
        return tokens.parts(start,end,false).map(([a,b])=>valueType(tokens,a,b,analysis,depth));
    }

    function methodGroup(owner, name) {
        if (!owner) return [];
        if (!owner.groups) {
            owner.groups = new Map();
            for (const m of owner.members) {
                if (m.kind !== "method") continue;
                if (!owner.groups.has(m.name)) owner.groups.set(m.name, []);
                owner.groups.get(m.name).push(m);
            }
        }
        const result = [], nearest = new Map();
        for (const member of owner.groups.get(name) || []) {
            let params = member.params;
            if (!params) {
                const tokens = tokenize("", member.sig || "()");
                params = tokens.parts(1, tokens.text.length - 1, true).map(([a, b]) => ({
                    type: tokens.text.slice(a, b - 1).join(""), name: tokens.text[b - 1]
                }));
            }
            const key = (member.parameters?.length || 0)+":"+params.map(p => p.type).join("|");
            // A derived declaration hides the base signature. Two declarations
            // at the same depth can become ambiguous after substituting T.
            if (nearest.has(key) && (member.depth == null || nearest.get(key) < member.depth)) continue;
            nearest.set(key, member.depth);
            result.push({ ...member, params });
        }
        return result;
    }

    function callMethods(owner,raw,args,analysis) {
        if (analysis.requireKnownType && args.some(t=>!t)) return [];
        const ref=typeRef(raw);
        if (!ref || (ref.args.length && !ref.args.every(t=>{
            const local=typeRef(t.replace(/(?:\[\]|\?)+$/,''));
            return (local && analysis.classes.get(local.name)?.declaration?.parameters.length===local.args.length) ||
                window.ZanRelations.knownArgument(t,analysis.syntax.meta,window.ZanIntelliSense,0,!owner?.sdk);
        }))) return [];
        return bindMethods(methodGroup(owner,ref.name),args,ref.args.length ? ref.args : null);
    }

    function callOwner(prefix, analysis, depth = 0) {
        if (prefix.trimEnd().endsWith(".")) return receiver(prefix, analysis, depth);
        return analysis.owner && resolveMembersForIdentifier(analysis.owner.name, analysis);
    }

    // Follow each call's selected return type, preserving arrays and generic element types.
    function receiver(prefix, analysis, depth = 0, overload) {
        if (depth > 10) return null;
        const tokens = tokenize("", prefix);
        const { text, pair } = tokens;
        const chain = [];
        let i = text.length - 1;
        while (i >= 0 && [".", "?."].includes(text[i])) {
            i--;
            let indexed = 0;
            while (text[i] === "]") {
                if (pair[i] === undefined) return null;
                i = pair[i] - 1;
                indexed++;
            }
            const call = text[i] === ")";
            let args;
            if (call) {
                if (pair[i] === undefined) return null;
                if (groupedValue(text,pair[i])) {
                    const type=valueType(tokens,pair[i]+1,i,analysis,depth+1);
                    if (!type) return null;
                    chain.push({type,indexed});
                    break;
                }
                args = argumentsOf(tokens, pair[i] + 1, i, analysis, depth);
                i = pair[i] - 1;
            }
            const last = i;
            if (text[i] === ">") i = anglePair(text,i)-1;
            if (!/^[A-Za-z_]\w*$/.test(text[i] || "") && literalType(text[i])!=="string") return null;
            chain.push({ name: text.slice(i,last+1).join(""), call, args, indexed });
            i--;
        }
        const root = chain.pop();
        if (!root) return null;
        // Carry only the terminal call's choice to this completion. Never
        // attach it to the cached model or to a subsequent field/index access.
        function pick(group,part) {
            const selected=selectOverload(group,part.args);
            if (overload && selected && !chain.length && !part.indexed && group.length>1) {
                Object.assign(overload,{selected,group,args:part.args});
            }
            return selected;
        }
        let rawType = root.type || root.name;
        if (!root.type && !root.call) {
            if (literalType(root.name)==="string") rawType="string";
            else if (root.name === "this" && analysis.owner) rawType = analysis.owner.name;
            else if (root.name === "base" && analysis.owner) {
                const base = (window.ZanRelations.classParts(analysis.owner)?.[0] || analysis.owner).bases[0];
                rawType = base?.args.length ? `${base.name}<${base.args.join(",")}>` : base?.name;
            }
            else if (analysis.varTypes.has(root.name)) rawType = variableType(root.name, analysis, depth,
                !chain.length && !root.indexed ? overload : null);
            else if ((analysis.owner?.bases.length || window.ZanRelations.classParts(analysis.owner)) &&
                !classFiles.has(root.name) && !Object.hasOwn(TYPE_CATALOG,root.name)) {
                const inherited = callOwner("",analysis)?.members.find(m=>m.name === root.name && m.kind !== "method");
                if (inherited) rawType = inherited.type;
            }
        } else if (root.call && text[i] !== "new") {
            if (analysis.scope?.bindings.has(typeRef(root.name)?.name)) return null;
            let group = callMethods(callOwner("", analysis), root.name, root.args,analysis);
            if (analysis.scope?.method.modifiers.includes('static')) group=group.filter(m=>m.modifiers?.includes('static'));
            rawType = pick(group,root)?.ret;
        }
        const staticOnly = !root.call && rawType === root.name && !["this", "base"].includes(root.name) && !analysis.varTypes.has(root.name);
        for (let n = 0; n < root.indexed; n++) rawType = elementType(rawType);
        let current = resolveTypedReceiver(rawType, analysis, staticOnly);
        while (current && chain.length) {
            const part = chain.pop();
            const member = part.call ? pick(callMethods(current, part.name, part.args,analysis),part) :
                current.members.find(m => m.name === part.name && m.kind !== "method");
            if (!member) return null;
            rawType = member.ret || member.type;
            for (let n = 0; n < part.indexed; n++) rawType = elementType(rawType);
            current = resolveTypedReceiver(rawType, analysis);
        }
        if (!current && rawType && !chain.length) return { rawType, typeName: rawType, members: [] };
        return current && { ...current, rawType };
    }

    // The language server can offer a plain field of a different overload's
    // result. Only remove an exact field match from a known sibling declaration.
    // Server edits, extensions and missing declarations carry no such proof.
    function otherOverloadFields(overload,resolved,analysis,available) {
        if (!overload?.selected || !resolved.complete || resolved.sdk || resolved.builtin) return;
        const {selected,group,args}=overload, r=window.ZanRelations;
        const meta=analysis.syntax.meta;
        if (!meta.valid || !meta.target || workspaceIndex.get(selected.path)?.target!==meta.target) return;
        const owner=r.generationType(selected.owner,selected), result=r.generationType(selected.ret,selected);
        const known=t=>typeof t==='string' && r.knownArgument(t,meta,window.ZanIntelliSense,0,true,true);
        if (!owner || owner.partialHeader || !result || result.path!==resolved.path || selected.ret!==resolved.rawType ||
            !args.every(known) || !selected.params.every(p=>known(p.type))) return;
        const fields=new Map();
        for (const other of group) {
            if (other===selected || other.ret===selected.ret || other.params.length!==args.length ||
                other.sdk || other.path!==selected.path || other.owner!==selected.owner ||
                !other.params.every(p=>known(p.type))) continue;
            const type=r.generationType(other.ret,other);
            if (!type || type===result || type.partialHeader || type.parameters.length) continue;
            for (const f of type.fieldDefs) if (f.kind==='field' && !available.has(f.name) &&
                f.modifiers.includes('public') && !f.modifiers.includes('static')) fields.set(f.name,f.type);
        }
        return fields;
    }

    // A chain can start on an earlier line. Reuse the model's comment-free
    // token stream, stopping at the previous statement or block boundary.
    function memberPrefix(prefix, analysis, lineNumber) {
        if (lineNumber <= 1 || !prefix.trimEnd().endsWith(".")) return prefix;
        const {positions,text} = analysis.syntax.tokens;
        let low = 0, high = positions.length;
        while (low < high) {
            const mid = (low + high) >>> 1;
            if (positions[mid].line < lineNumber) low = mid + 1;
            else high = mid;
        }
        if (![".","?."].includes(text[low-1]) && !/^\s*(?:\??\.|[)\]])/.test(prefix)) return prefix;
        let start = low;
        while (start && low-start < 2048 && ![";","{","}","="].includes(text[start-1])) start--;
        return analysis.syntax.tokens.render(start,low) + " " + prefix;
    }

    function tokenAtPosition(positions,line,column) {
        let lo=0,hi=positions.length;
        while (lo<hi) {
            const mid=(lo+hi)>>>1, p=positions[mid];
            if (p.line<line || p.line===line && p.column<column) lo=mid+1;
            else hi=mid;
        }
        return lo;
    }

    // Monaco's word API also returns words in comments and strings. Check the
    // lexical token at that coordinate before consulting any symbol provider.
    function isCodeWord(model,position) {
        const word = model.getWordAtPosition(position);
        if (!word) return false;
        if (!/^[A-Za-z_]\w*$/.test(word.word)) return true;
        const {positions,text} = modelAnalysis(model).syntax.tokens;
        const lo=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        return positions[lo]?.line===position.lineNumber && positions[lo].column===word.startColumn && text[lo]===word.word;
    }

    function localAt(model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const file = modelAnalysis(model).syntax;
        const hit = window.ZanRelations.localAt(file,{lineNumber:position.lineNumber,column:word.startColumn});
        return hit?.binding.name === word.word ? hit : null;
    }

    function localHover(monaco,model,position,hit) {
        const {binding,method} = hit;
        const {name,type,kind,uses,declaration} = binding;
        const word = model.getWordAtPosition(position);
        const inferred = type?.expression ? variableType(name,analyzeModel(model,{
            lineNumber:declaration.line,column:declaration.column
        })) : type;
        const label = kind === 'parameter' ? '方法参数' : kind === 'lambda' ? 'Lambda 参数' : '局部变量';
        const reads = uses.filter(u=>u.access !== 'write').length;
        const writes = uses.filter(u=>u.access !== 'read').length;
        const contents = [{value:codeExample(`${inferred || 'var'} ${name}`),isTrusted:false}];
        const docs = kind === 'parameter' && method.docs?.params[name];
        if (docs) contents.push({value:escapeDoc(docs),isTrusted:false});
        contents.push({value:`${label} · ${escapeDoc(method.owner+'.'+method.name)} · 第 ${declaration.line} 行声明`,isTrusted:false});
        contents.push({value:`${uses.length} 处引用 · ${reads} 次读取 · ${writes} 次写入　Shift+F12 查看`,isTrusted:false});
        return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),contents};
    }

    // Use the live document's token pairs so comments, newlines and nested calls
    // between the method name and its last argument preserve overload identity.
    function invocationAt(analysis,position,word) {
        const tokens = analysis.syntax.tokens;
        const {positions,text,pair} = tokens;
        const lo=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        if (text[lo]!==word.word) return {};
        let open=lo+1;
        if (text[open]==='<') open=Math.max(open,anglePair(text,open)+1);
        const args=text[open]==='(' && pair[open] ? argumentsOf(tokens,open+1,pair[open],analysis) : null;
        return {args,ctor:text[lo-1]==='new',type:text.slice(lo,open).join('')};
    }

    // An unqualified call can cross files via inheritance or another part of
    // the enclosing class. Local bindings still take precedence.
    function implicitCall(analysis,position,word) {
        const parts=window.ZanRelations.classParts(analysis.owner);
        if ((!parts && !analysis.owner?.parents.length) || !analysis.scope || analysis.scope.bindings.has(word.word)) return null;
        const {text,positions}=analysis.syntax.tokens;
        const i=tokenAtPosition(positions,position.lineNumber,word.startColumn);
        if (text[i]!==word.word || text[i+1]!=='(' || ['new','.','?.'].includes(text[i-1])) return null;
        const owner=callOwner('',analysis);
        if (!owner) return null;
        const candidates=owner.members.filter(m=>m.name===word.word);
        if (!candidates.length || candidates.some(m=>m.kind!=='method' || (!parts && !m.sdk))) return null;
        const stat=analysis.scope.method.modifiers.includes('static');
        const members=candidates.filter(m=>!stat || m.modifiers.includes('static'));
        return members.length ? {...owner,members,sdk:members.every(m=>m.sdk)} : null;
    }

    function definitionAt(model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return [];
        const prefix = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
        const analysis = analyzeModel(model, position);
        const owner = receiver(memberPrefix(prefix,analysis,position.lineNumber), analysis) ||
            implicitCall(analysis,position,word);
        if (!owner && !prefix.trimEnd().endsWith('.') && analysis.owner && !analysis.scope.method.modifiers.includes('static') && !analysis.scope.bindings.has(word.word)) {
            const field = analysis.classes.get(analysis.owner.name)?.members.find(m=>m.htmlControl && m.name===word.word);
            if (field) return [field];
        }
        if (prefix.trimEnd().endsWith(".") && !owner) return [];
        if (owner) {
            const matches = owner.members.filter(m=>m.name === word.word);
            if (!matches.length && owner.hidden?.has(word.word)) return [];
            // A missing member cannot be supplied by another namespace's
            // identically named class through the global definition fallback.
            const receiverName=typeRef(owner.typeName)?.name.split('.').at(-1);
            if (!matches.length && classFiles.get(receiverName)?.size > 1) return [];
            const {args,type} = invocationAt(analysis,position,word);
            const group = args ? callMethods(owner,type,args,analysis) : methodGroup(owner, word.word);
            if (args && !group.length && (type!==word.word || matches.some(m=>m.parameters?.length))) return [];
            const selected = args && selectOverload(group,args);
            if(args && !selected && group.length===1 && group[0].params.length===args.length && args.every(Boolean)) return [];
            const exact = (selected ? [selected] : group.length ? group : matches).filter(m=>m.path && m.line && m.column);
            if (exact.length) return exact.map(m=>({name:m.name,kind:m.kind,owner:m.owner,path:m.path,line:m.line,column:m.column,signature:m.sig || ""}));
        }
        if (owner?.sdk) return [];
        if (!owner && !analysis.varTypes.has(word.word)) {
            const entry = sdkClass(word.word,analysis) || (!analysis.classes.has(word.word) && !classFiles.has(word.word) && builtinClass(word.word));
            if (entry) {
                const {args,ctor,type} = invocationAt(analysis,position,word);
                if (ctor && args) {
                    const constructors = resolveMembersForIdentifier(type,analysis)?.constructors || [];
                    const selected = selectOverload(constructors,args);
                    if (selected) return [selected];
                    if (constructors.length>1) return constructors;
                }
                return [entry.cls.declaration];
            }
        }
        // Global name lookup cannot establish a field's receiver. A resolved
        // local field has already been handled by the relationship index.
        let hits = findDefinition(word.word, owner && owner.typeName,analysis.syntax.meta)
            .filter(d=>d.kind!=='field' && d.kind!=='property');
        if (hits.length > 1) {
            const preferred = findWorkspaceClass(owner?.typeName || word.word, analysis);
            const parts=window.ZanRelations.classParts(preferred?.cls.declaration);
            if (parts) hits=hits.filter(d=>parts.some(t=>t.path===d.path));
            else if (preferred && hits.some(d => d.path === preferred.path)) hits = hits.filter(d => d.path === preferred.path);
        }
        return owner && owner.typeName !== "this" ? hits.filter(d => d.owner === owner.typeName) : hits;
    }

    function mapMemberKind(monaco, kind) {
        const K = monaco.languages.CompletionItemKind;
        switch (kind) {
            case "method": return K.Method;
            case "property": return K.Property;
            case "event": return K.Event;
            case "field": return K.Field;
            case "class": return K.Class;
            case "variable": return K.Variable;
            default: return K.Property;
        }
    }

    // =========================================================================
    // 5. Public Providers (Completion / Hover / SignatureHelp)
    // =========================================================================
    // Source comments are plain text, including when they resemble Markdown links.
    function escapeDoc(text) {
        return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/[\\`*_{}\[\]()#+!|~]/g, '\\$&');
    }
    function codeExample(text) {
        // A code sample is untrusted source and may contain Markdown fences.
        const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) || []).map(s=>s.length+1)));
        return `${fence}zan\n${text}\n${fence}`;
    }
    function documentation(docs, includeParams = true) {
        const lines = [];
        if (docs?.summary) lines.push(escapeDoc(docs.summary));
        if (includeParams && docs) for (const [name, value] of Object.entries(docs.params)) {
            lines.push('`' + name + '`　' + escapeDoc(value));
        }
        if (docs?.returns) lines.push('**返回值**　' + escapeDoc(docs.returns));
        if (docs?.example) lines.push('**示例**\n\n' + codeExample(docs.example));
        return {value: lines.join('\n\n'), isTrusted: false};
    }
    function symbolHover(monaco, model, position, symbol, incoming = [], memberRefs) {
        const word = model.getWordAtPosition(position);
        if (!word || word.word !== symbol?.name) return null;
        const name = (symbol.owner || symbol.namespace) ? `${symbol.owner || symbol.namespace}.${symbol.name}` : symbol.name;
        const signature = symbol.kind === 'method' ? (symbol.ctor ? symbol.name : symbol.ret + ' ' + name) +
            (symbol.sig || genericSuffix(symbol.parameters)+'(' + symbol.params.map(p => p.label).join(', ') + ')') : `${symbol.type || symbol.kind} ${name}`;
        const contents = [{value: codeExample(signature),isTrusted:false}];
        if (symbol.docs) contents.push(documentation(symbol.docs));
        contents.push({value: escapeDoc(symbol.path) + ' · 第 ' + symbol.line + ' 行', isTrusted:false});
        if (memberRefs) {
            const reads=memberRefs.filter(e=>e.site.access!=='write').length;
            const writes=memberRefs.filter(e=>e.site.access!=='read').length;
            const kind=symbol.kind==='property'?'属性':'字段';
            contents.push({value:`${kind} · ${memberRefs.length} 处引用 · ${reads} 次读取 · ${writes} 次写入　Shift+F12 查看`,isTrusted:false});
        }
        if (incoming.length) {
            const examples = [`**工程用法**　${incoming.length} 处调用 · Alt+Shift+F12 预览`];
            const seen = new Set();
            for (const {site,caller} of incoming) {
                const source = window.ZanRelations.sourceOf(site.path);
                if (!source || seen.has(caller)) continue;
                const prefix = source.slice(Math.max(0,site.offset-70),site.offset);
                const start = site.offset-prefix.length+1+Math.max(prefix.lastIndexOf('\n'),prefix.lastIndexOf('{'),prefix.lastIndexOf(';'));
                const end = Math.min(site.endOffset,site.offset+120);
                const sample = source.slice(start,end).trim().replace(/\r?\n\s*/g,' ') + (end < site.endOffset ? '…' : '');
                examples.push(escapeDoc(`${caller.owner}.${caller.name} · ${site.path}:${site.line}`) + '\n\n' + codeExample(sample));
                seen.add(caller);
                if (seen.size === 2) break;
            }
            contents.push({value:examples.join('\n\n'),isTrusted:false});
        }
        return { range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),contents };
    }

    function callbackSignature(member,analysis,model) {
        if (member?.kind !== 'field' || member.htmlControl) return null;
        const d=window.ZanRelations.delegateFor(member.type,member.owner,member.path || analysis.syntax,modelPaths.get(model));
        if (!d) return null;
        return {...d, sig:'('+d.params.map(p=>p.label).join(', ')+')', docs:member.docs, specialized:true};
    }

    // Both signature help and value completion must start with the same set
    // of accessible declarations. Only signature help may pick a fallback.
    function callSignatures(analysis,model,open) {
        const {text} = analysis.syntax.tokens;
        const first = text[open-1] === ">" ? anglePair(text,open-1)-1 : open-1;
        if (first < 0 || !/^[A-Za-z_]\w*$/.test(text[first])) return null;
        const raw = text.slice(first,open).join("");
        const name=text[first];
        let owner, methods, explicit;
        if (text[first-1] === "new") {
            owner = resolveMembersForIdentifier(raw, analysis);
            methods = owner?.constructors || [];
        } else {
            if (raw!==name) explicit=typeRef(raw)?.args || [];
            const implicit = !['.','?.'].includes(text[first-1]);
            const start=chainStart(analysis.syntax.tokens,first);
            const stat=analysis.scope?.method.modifiers.includes('static');
            if (start<0 || (stat && ['this','base'].includes(text[start]))) return null;
            owner = callOwner(analysis.syntax.tokens.render(start,first), analysis);
            const invoke=name==='Invoke' && ['.','?.'].includes(text[first-1]);
            const field=invoke ? first-2 : first;
            const qualified=['.','?.'].includes(text[field-1]);
            const local=!qualified && analysis.scope?.bindings.has(text[field]);
            const target=invoke ? callOwner(analysis.syntax.tokens.render(start,field),analysis) : owner;
            const member=!local && target?.members.find(m=>m.name===text[field]);
            const callback=callbackSignature(member,analysis,model);
            if (callback) {
                owner={typeName:target.typeName+(invoke ? '.'+member.name : '')};
                methods=[callback];
            } else methods=local && !invoke ? [] : methodGroup(owner,name);
            if (stat && (implicit || (callback && !qualified))) {
                methods = methods.filter(m => (callback ? member : m).modifiers?.includes('static'));
            }
        }
        return {name,owner,methods,explicit};
    }

    function tokenBoundary(positions,offset) {
        let low=0,high=positions.length;
        while (low<high) {
            const mid=(low+high)>>>1;
            if (positions[mid].offset<offset) low=mid+1; else high=mid;
        }
        return low;
    }

    // Assignment hints need the declared type on the left, while value
    // expressions on the right resolve against the still-visible outer scope.
    function assignmentBinding(scope,name,position) {
        const declared=scope.initializing.get(name);
        return declared?.declaration.offset===position.offset ? declared : scope.bindings.get(name);
    }

    // Read both sides of a bare method-group assignment from the live token
    // stream. Whitespace, comments and line breaks do not change its meaning.
    function bindingContext(analysis,model,low) {
        const {scope,syntax}=analysis;
        if (!scope) return null;
        const {text,pair}=syntax.tokens;
        const id=word=>!!word && /^[a-zA-Z_]\w*$/.test(word);
        let eq=low-1;
        while (text[eq]==='.' && id(text[eq-1])) eq-=2;
        if (text[eq]!=='=') return null;
        const compound=['+','-'].includes(text[eq-1]);
        const last=eq-(compound?2:1), name=text[last];
        if (!id(name) || text[last-1]==='?.') return null;
        const qualified=text[last-1]==='.';
        const isStatic=scope.method.modifiers.includes('static');
        const local=!qualified && assignmentBinding(scope,name,syntax.tokens.positions[last]);
        let signature,raw,fieldOwner;
        if (local) {
            raw=local.type;
            signature=window.ZanRelations.delegateFor(raw,scope.owner.name,syntax,modelPaths.get(model));
        } else {
            let start=last;
            if (qualified) {
                while (start>0 && last-start<512 && ![';','{','}','=',','].includes(text[start-1])) {
                    if (pair[start-1]<start-1) start=pair[start-1]; else start--;
                }
                if (isStatic && ['this','base'].includes(text[start])) return null;
            }
            const target=callOwner(syntax.tokens.render(start,last),analysis);
            const field=target?.members.find(m=>m.kind==='field' && m.name===name);
            if (!field || (!qualified && isStatic && !field.modifiers?.includes('static'))) return null;
            raw=field.type;fieldOwner=field.owner;
            signature=callbackSignature(field,analysis,model);
        }
        if (!signature) return null;
        const explicit=eq+1<low;
        const invalid=isStatic && ['this','base'].includes(text[eq+1]);
        const target=invalid ? null : callOwner(syntax.tokens.render(eq+1,low),analysis);
        return {name,fieldOwner,signature,raw,explicit,target,staticOnly:!explicit && isStatic,remove:text[eq-1]==='-'};
    }

    function bindingSuggestions(monaco,model,analysis,context,range,tail) {
        const {name,signature,raw,explicit,target,staticOnly,remove}=context;
        const {scope}=analysis, kinds=monaco.languages.CompletionItemKind;
        const suggestions=[];
        const hidden=label=>!explicit && scope.bindings.has(label);
        const expected=`${name} · ${signature.ret} (${signature.params.map(p=>p.type).join(', ')})`;
        const sameDelegate=d=>d && signature.path===d.path && signature.offset===d.offset;
        // The language server may suggest a call snippet here. Accepting one
        // would execute the handler. Rebuild confirmed method groups as names.
        function matchingMethods(receiver,requireStatic) {
            if (!receiver) return [];
            const names=new Set(), blocked=new Set(), matches=[];
            for (const m of receiver.members) {
                if (m.kind==='method' && m.owner) names.add(m.name);
                else if (m.kind!=='method') blocked.add(m.name);
            }
            for (const label of names) {
                if (blocked.has(label)) continue;
                const group=methodGroup(receiver,label).filter(m=>m.owner &&
                    (!requireStatic || m.modifiers?.includes('static')) && window.ZanRelations.matchesDelegate(m,signature));
                if (group.length===1) matches.push(group[0]);
            }
            return matches;
        }
        // Names affect ordering only. They never override a signature mismatch
        // or resolve a declaration in the call index.
        const words=id=>new Set((id?.match(/[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+/g) || [])
            .map(word=>word.toLowerCase()).filter(word=>!['on','handle','handler'].includes(word)));
        const fieldWords=words(name), ownerWords=words(context.fieldOwner);
        function rank(m) {
            const parts=words(m.name);
            const field=[...fieldWords].some(w=>parts.has(w));
            const owner=[...ownerWords].some(w=>parts.has(w));
            const params=m.params.length && m.params.every((p,i)=>p.name===signature.params[i].name);
            return 7-(field?4:0)-(owner?2:0)-(params?1:0);
        }
        function suggestMethod(m,prefix='') {
            const label=prefix+m.name;
            suggestions.push({label,kind:kinds.Method,insertText:label,range,sortText:(prefix?'02_':'00_')+rank(m)+'_'+label,
                detail:`${m.ret} ${m.owner}.${m.name}${m.sig} · 匹配 ${name}`,
                documentation:m.docs?documentation(m.docs):{value:escapeDoc(expected),isTrusted:false}});
        }
        for (const m of matchingMethods(target,staticOnly)) if (!hidden(m.name)) suggestMethod(m);
        if (!explicit) {
            // Only inspect project types in the current lexical scope. Cache by
            // constructed type, so repeated variables don't repeat the lookup.
            const groups=new Map();
            for (const [label,binding] of scope.bindings) {
                if (label===name && binding.type===raw) continue;
                if (binding.type===raw && sameDelegate(window.ZanRelations.delegateFor(raw,
                    scope.owner.name,analysis.syntax,modelPaths.get(model)) || sdkDelegate(raw,analysis.syntax.meta))) {
                    suggestions.push({label,kind:kinds.Variable,range,insertText:label,detail:`${raw} · ${name}`,sortText:'01_'+label});
                    continue;
                }
                const type=binding.type?.expression ? variableType(label,analysis) : binding.type;
                const root=typeRef(type)?.name;
                if (!root || (!analysis.classes.has(root) && !classFiles.has(root))) continue;
                if (!groups.has(type)) groups.set(type,matchingMethods(resolveTypedReceiver(type,analysis),false));
                for (const m of groups.get(type)) suggestMethod(m,label+'.');
            }
        }
        for (const m of target?.members || []) {
            if (m.kind!=='field' || m.type!==raw || hidden(m.name) || m.modifiers?.includes('event') ||
                (staticOnly && !m.modifiers?.includes('static')) || (!explicit && name===m.name)) continue;
            const other=callbackSignature(m,analysis,model) || sdkDelegate(raw,analysis.syntax.meta);
            if (sameDelegate(other))
                suggestions.push({label:m.name,kind:kinds.Field,range,insertText:m.name,detail:raw,sortText:'01_'+m.name});
        }
        if (!context.argument && !explicit && !remove && /^\s*(?:;|\/\/|$)/.test(tail) && model.getPositionAt &&
            analysis.scope.owner.close?.line>range.endLineNumber && window.ZanActions) {
            const opts=model.getOptions?.();
            const indent=opts?.insertSpaces===false?'\t':' '.repeat(opts?.tabSize || 4);
            const stub=window.ZanActions.handlerStub(scope,analysis.syntax.source,name,signature,indent);
            if (stub) {
                const pos=model.getPositionAt(stub.start);
                const insert={startLineNumber:pos.lineNumber,startColumn:pos.column,endLineNumber:pos.lineNumber,endColumn:pos.column};
                suggestions.push({label:stub.name+'  ·  生成处理方法',filterText:stub.name,kind:kinds.Snippet,range,sortText:'09_'+stub.name,
                    detail:stub.signature,documentation:{isTrusted:false,value:codeExample(stub.text.trim())},
                    insertText:stub.name+(/^\s*;/.test(tail)?'':';'),
                    additionalTextEdits:[{range:insert,text:stub.text}],
                    command:{id:'zan.selectHandler',title:'编辑新处理方法',arguments:[model.uri?.toString(),stub.signature,stub.placeholder]}});
            }
        }
        return {suggestions,suppressed:true};
    }

    // Walk back across a complete receiver, skipping argument lists and
    // indexers. An operator before the chain is not part of the expression.
    function chainStart({text,pair},end,complete=false) {
        let i=end;
        while (complete || ['.','?.'].includes(text[i-1])) {
            i-=complete ? 1 : 2;
            complete=false;
            while (text[i]===']' && pair[i]<i) i=pair[i]-1;
            if (text[i]===')' && pair[i]<i) {
                if (groupedValue(text,pair[i])) return pair[i];
                i=pair[i]-1;
            }
            if (text[i]==='>') i=anglePair(text,i)-1;
            if (i<0 || (!/^[A-Za-z_]\w*$/.test(text[i]) && literalType(text[i])!=="string")) return -1;
            if (text[i-1]==='new') return i-1;
        }
        return i;
    }

    function expectedValue(analysis,model,end) {
        const {scope,syntax}=analysis;
        if (!scope) return null;
        const {tokens}=syntax, {text,positions,pair}=tokens;
        const start=chainStart(tokens,end), prev=text[start-1];
        const result=(type,source,name,exclude)=>{
            if (typeof type!=='string' || !type || /^(?:void|var|unknown|ref|out|in|params)\b/.test(type)) return null;
            return {type,source,name,exclude,start};
        };
        if (prev==='return') {
            if (scope.inLambda || scope.method.ctor) return null;
            return result(scope.method.ret,'返回值');
        }
        if (prev==='=') {
            const last=start-2, name=text[last];
            if (!/^[A-Za-z_]\w*$/.test(name || '') || text[last-1]==='?.' || text[start]==='=') return null;
            const qualified=text[last-1]==='.';
            if (!qualified && scope.inInitializer) return null;
            const local=!qualified && assignmentBinding(scope,name,positions[last]);
            if (local) {
                // A var initializer cannot supply its own expected type, even
                // when the completed expression is already in the buffer.
                if (local.declaration.offset===positions[last].offset) {
                    return local.inferred ? null : result(local.type,'赋值 '+name,name);
                }
                return result(variableType(name,analysis),'赋值 '+name,name,start===end && name);
            }
            const first=chainStart(tokens,last), stat=scope.method.modifiers.includes('static');
            if (first<0 || (stat && ['this','base'].includes(text[first]))) return null;
            const owner=callOwner(tokens.render(first,last),analysis);
            const target=owner?.members.find(m=>m.name===name && ['field','property'].includes(m.kind));
            if (!target || (!qualified && stat && !target.modifiers?.includes('static'))) return null;
            // Unqualified access and this.x denote the same field unless a
            // local hides x. Preserve other.x and inherited base.x as choices.
            const localName=scope.bindings.has(name);
            const self=(a,b)=>a===b ? !localName : b===a+2 &&
                (text[a]==='this' || (text[a]===scope.owner.name && !analysis.varTypes.has(text[a]) &&
                    target.modifiers?.includes('static')));
            const sameReceiver=text.slice(first,last).join('')===text.slice(start,end).join('') ||
                (self(first,last) && self(start,end));
            const expected=result(target.type,'赋值 '+name,name,sameReceiver && name);
            if (expected) expected.qualifiedAssignment=qualified;
            return expected;
        }
        if (prev!=='(' && prev!==',') return null;
        let open=start-1;
        while (open>0 && text[open]!=='(') {
            if (pair[open]<open) open=pair[open];
            else if ([';','{','[',']','}',')'].includes(text[open])) return null;
            open--;
        }
        if (open<1) return null;
        const call=callSignatures(analysis,model,open);
        if (!call?.methods.length) return null;
        if (prev===',' && ['(',','].includes(text[start-2])) return null;
        const args=argumentsOf(tokens,open+1,start,analysis), index=args.length;
        // Never prefer a shorter overload just because the user hasn't yet
        // typed the next comma. All surviving signatures must agree here.
        const candidates=bindMethods(call.methods,args,call.explicit,true).filter(m=>m.params.length>index &&
            args.every((type,i)=>window.ZanRelations.conversion(type,m.params[i].type,analysis.syntax.meta)>=0));
        const params=candidates.map(m=>m.params[index]);
        const param=params[0];
        if (!param || params.some(p=>p.type!==param.type)) return null;
        const name=params.every(p=>p.name===param.name) ? param.name : null;
        const expected=result(param.type,name ? '参数 '+name : `第 ${index+1} 个参数`,name);
        if (expected) {
            expected.open=open;
            if (args.every(Boolean)) {
                const signature=parameterDelegate(candidates[0],index,analysis);
                if (window.ZanRelations.simpleDelegate(signature) && candidates.every(m=>{
                    const d=parameterDelegate(m,index,analysis);
                    return d && d.path===signature.path && d.offset===signature.offset;
                })) {
                    const explicit=start<end;
                    const target=callOwner(tokens.render(start,end),analysis);
                    if (target) expected.callback={signature,target,explicit,raw:param.type,argument:true,
                        name:call.name+' · '+(name || param.type),fieldOwner:call.owner?.typeName,
                        staticOnly:!explicit && scope.method.modifiers.includes('static')};
                }
            }
            // Short library parameter names like i and v convey little intent.
            // A literal key in a key/value API is better evidence for ranking only.
            if (name?.length===1 && call.methods.every(m=>m.sdk)) expected.rankName='';
            // In a key/value call the literal key is often the strongest name
            // signal. Do not change the signature or infer a new parameter type.
            if (index===1 && start===open+3 && (call.methods.every(m=>m.sdk) || ['v','val','value'].includes(name)) && candidates.every(m=>m.params[0]?.name==='key' && m.params[0].type==='string') &&
                /^"[a-zA-Z_]\w*"$/.test(text[open+1])) expected.rankName=text[open+1].slice(1,-1);
            if (call.methods.length===1 && !call.methods[0].ctor) {
                expected.repeatIndex=index;
                expected.arity=call.methods[0].params.length;
            }
            expected.used=new Set(tokens.parts(open+1,start,false).filter(([a,b])=>b===a+1).map(([a])=>text[a]));
        }
        return expected;
    }

    // Tie breakers only apply to values whose type has already been checked.
    // Split complete words so that filePath and file_path match, unlike profilePath.
    function nameWords(name) {
        return name?.match(/[A-Z]+(?=[A-Z][a-z]|\d|_|$)|[A-Z]?[a-z]+|\d+/g)?.map(w=>w.toLowerCase()) || [];
    }

    // A repeated argument is evidence only when it belongs to the same
    // binding at the same slot of two preceding calls. Do not scan past the
    // enclosing method or use later expressions in an edited document.
    function repeatedArgument(scope,tokens,first,open,index) {
        const {text,pair,positions,parts}=tokens;
        if (first<0 || ![1,3].includes(open-first) || text[first-1]==='new') return;
        const receiver=open-first===3 && scope.bindings.get(text[first]);
        const call=text.slice(first,open);
        const refersTo=(binding,offset)=>binding?.uses[tokenBoundary(binding.uses,offset)]?.offset===offset;
        let previous;
        const stop=Math.max(open-384,call.length);
        for (let i=open-1;i>=stop && positions[i].offset>scope.method.offset;i--) {
            if (text[i]!=='(' || text[i-1]!==text[open-1] || !(pair[i]<open)) continue;
            const start=i-call.length;
            if (chainStart(tokens,i-1)!==start || !call.every((v,j)=>text[start+j]===v)) continue;
            if (text[start-1]==='new') continue;
            if (receiver && !refersTo(receiver,positions[start].offset)) return;
            const arg=parts(i+1,pair[i],false)[index];
            if (!arg || arg[0]+1!==arg[1]) return;
            const pos=positions[arg[0]], name=text[arg[0]], binding=scope.bindings.get(name);
            if (!refersTo(binding,pos.offset)) return;
            if (previous) return previous===name ? name : undefined;
            previous=name;
        }
    }

    // Only a completed assignment immediately before return in this block
    // counts. A shadowed name and a write to a different instance do not.
    function justAssigned(analysis,expected,end) {
        const {scope,syntax:{tokens}}=analysis;
        const {text,pair}=tokens;
        const stop=expected.start-2;
        if (text[expected.start-1]!=='return' || text[stop]!==';') return;
        let first=stop-1;
        while (first>=0 && ![';','{','}'].includes(text[first])) {
            if (stop-first>128 || text[first]==='=>') return;
            if (pair[first]<first) first=pair[first];
            first--;
        }
        first++;
        const qualified=text[first+1]==='.';
        const lhs=first+(qualified ? 2 : 0), name=text[lhs];
        if (text[lhs+1]!=='=' || lhs+2>=stop || text[lhs+2]==='=' || !scope.owner.fields.has(name)) return;
        // On read-modify-write, the caller may be returning a saved old value.
        if (text.slice(lhs+2,stop).includes(name)) return;
        const isStatic=scope.owner.fieldDefs.find(f=>f.name===name)?.modifiers.includes('static');
        const self=i=>isStatic ? text[i]===scope.owner.name && !analysis.varTypes.has(text[i]) : text[i]==='this';
        if (qualified ? !self(first) : scope.bindings.has(name)) return;
        if (end===expected.start ? scope.bindings.has(name) : end!==expected.start+2 || !self(expected.start)) return;
        return name;
    }

    // A local derived from a parameter can be a better argument than the
    // unmodified input. Require prior use of the derived value and the same
    // source binding in the initializer, never just a similar spelling.
    function derivedArgument(scope,rankName,limit) {
        const source=scope.bindings.get(rankName);
        if (source?.kind!=='parameter' || rankName.length<2) return;
        const words=nameWords(rankName);
        let best;
        for (const [name,binding] of scope.bindings) {
            const end=binding.initializerEnd?.offset;
            if (!(end<limit) || binding.kind!=='local') continue;
            const parts=nameWords(name);
            if (parts.length<=words.length || !words.every((w,i)=>parts.at(i-words.length)===w)) continue;
            const ref=source.uses[tokenBoundary(source.uses,binding.declaration.offset)];
            if (!ref || ref.offset>=end || ref.access!=='read') continue;
            const i=tokenBoundary(binding.uses,limit), use=binding.uses[i-1];
            if (!use || use.offset<=end || use.access!=='read') continue;
            if (binding.uses.slice(0,i).some(u=>u.access!=='read')) continue;
            if (best) return;
            best=binding;
        }
        if (best && source.uses[tokenBoundary(source.uses,limit)-1]?.offset<best.initializerEnd.offset) return best.name;
    }

    // Learn naming conventions from *earlier* calls in this class. Use only
    // bare arguments, the same receiver spelling and the same parameter slot.
    // This is a tie breaker for compatible values, never a binding rule.
    function priorArgumentNames(analysis,first,open,index,arity) {
        const counts=new Map(), {text,positions,pair,parts}=analysis.syntax.tokens;
        if (first<0 || ![1,3].includes(open-first) || text[first-1]==='new') return counts;
        const call=text.slice(first,open), stop=Math.max(open-6000,call.length);
        for(let i=first-1;i>=stop && positions[i].offset>analysis.owner.offset;i--) {
            if(text[i]!=='(' || text[i-1]!==text[open-1] || !(pair[i]<first)) continue;
            const start=i-call.length;
            if(!call.every((v,j)=>text[start+j]===v) || ['new','.','?.'].includes(text[start-1])) continue;
            const args=parts(i+1,pair[i],false);
            if(args.length!==arity) continue;
            const [a,b]=args[index] || [];
            if(a+1!==b || !/^[A-Za-z_]\w*$/.test(text[a])) continue;
            const name=text[a],binding=analysis.scope.bindings.get(name);
            // An out-of-scope homonym in this method must not boost a local.
            if(positions[a].offset>analysis.scope.method.offset && binding &&
               binding.uses[tokenBoundary(binding.uses,positions[a].offset)]?.offset!==positions[a].offset) continue;
            counts.set(name,(counts.get(name)||0)+1);
        }
        return counts;
    }

    function valueOrdering(analysis,expected,end) {
        const {scope,syntax:{tokens}}=analysis;
        const rankName=expected.rankName ?? expected.name;
        const words=nameWords(rankName || (expected.open==null ? scope.method.name : ''));
        const bare=expected.start===end;
        const open=expected.open;
        const start=open==null ? expected.start-1 : chainStart(tokens,open-1);
        const limit=tokens.positions[start<0 ? open : start].offset;
        const receiver=open && open-start===3 && tokens.text[start];
        const assigned=justAssigned(analysis,expected,end);
        const derived=bare && expected.name && open!=null && rankName===expected.name && derivedArgument(scope,rankName,limit);
        const repeated=bare && expected.repeatIndex!=null && repeatedArgument(scope,tokens,start,open,expected.repeatIndex);
        const previous=bare && expected.repeatIndex!=null ? priorArgumentNames(analysis,start,open,expected.repeatIndex,expected.arity) : null;
        const returning=bare && tokens.text[expected.start-1]==='return';
        // Formatting a named field into a JSON string, e.g. "\"count\":" + Format(...).
        const key=bare && open!=null && tokens.text[start-1]==='+' &&
            /\\"([a-zA-Z_]\w*)\\"\s*:\s*(?:\\")?"$/.exec(tokens.text[start-2] || '')?.[1];
        const keyWords=nameWords(key || '');
        return (item,priority)=>{
            const label=item.label;
            if (priority>2) return String(priority);
            const binding=bare && scope.bindings.get(label);
            const parts=nameWords(label);
            let common=0;
            while (common<words.length && parts.at(-1-common)===words.at(-1-common)) common++;
            const exact=label===rankName || (common && common===words.length && common===parts.length);
            const reused=bare && (expected.used?.has(label) || receiver===label);
            const related=common>0 && words.at(-1).length>1;
            // Uses belong to this declaration, including when an inner block
            // shadows it. Ignore the current call's receiver and later uses.
            let recent=0;
            if (binding) {
                const index=tokenBoundary(binding.uses,limit);
                if (index) recent=binding.uses[index-1].offset;
                else if (binding.kind==='local') {
                    // In `int net = gross - tax; return ...` the last value
                    // produced was net, after both operands were read.
                    const initialized=binding.initializerEnd?.offset;
                    recent=initialized<limit ? initialized : binding.declaration.offset;
                }
            }
            const prior=previous?.get(label) || 0;
            const namedKey=keyWords.length && keyWords.every((w,i)=>parts.at(i-keyWords.length)===w);
            const shortForm=words.length>=2 && (label.toLowerCase()===words.map(w=>w[0]).join('') ||
                (parts.length===words.length && words.every((w,i)=>w===parts[i] || (parts[i].length<w.length && w.startsWith(parts[i]))) && common>0));
            const suffix=related && words.length===1 && words[0].length>=3 && parts.length>1;
            const prefix=open!=null && words.length>1 && parts.length===1 && parts[0].length>2 && words[0]===parts[0];
            const resultName=returning && binding?.kind==='local' && /^(?:res|result|output|response|retval)$/i.test(label);
            let group;
            if (repeated===label && !reused) {
                group=0;
                item.detail+=' · 前两次调用使用此变量';
            } else if (assigned===label && priority===2) {
                group=0;
                item.detail+=' · 上一句刚赋值';
            } else if (!repeated && derived===label && !reused) {
                group=0;
                item.detail+=' · 由参数 '+rankName+' 初始化';
            } else if (exact) group=1;
            else if (reused) group=5;
            else if (namedKey || resultName || shortForm || (prior>=2 && priority===2)) group=2;
            else if (binding && expected.qualifiedAssignment && parts.length===1 &&
                parts[0].length>1 && words.includes(parts[0])) group=2;
            else if (related && common>1) group=2;
            else group=binding || related ? 3 : 4;
            const distance=String(limit-recent).padStart(10,'0');
            // A weak historical match should not outweigh a just-produced
            // local. Discount lexical distance for related names and repeated slots.
            const boost=(suffix ? 3 : prefix ? 2 : 1)*(1+Math.min(prior,4));
            const distanceRank=String(Math.floor((limit-recent)/boost)).padStart(10,'0');
            return '0'+group+priority+distanceRank+distance;
        };
    }

    function provideCompletions(monaco, model, position, lspItems, contextTrigger=false) {
        const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        const word = model.getWordUntilPosition(position);
        const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn
        };

        const cached = modelAnalysis(model);
        const offset = model.getOffsetAt ? model.getOffsetAt(position) :
            model.getValue().split('\n').slice(0,position.lineNumber-1).reduce((n,line)=>n+line.length+1,position.column-1);
        if (cached.syntax?.tokens.inText(offset)) return { suggestions:[], suppressed:true };
        const analysis = analyzeModel(model, position);
        const suggestions = [];
        const seen = new Map();
        const tail=model.getLineContent(position.lineNumber).slice(word.endColumn-1).trimStart();
        const existingParen=tail.startsWith('(') || (tail.startsWith('<') && (()=>{
            const {text}=tokenize('',tail), last=anglePair(text,0);
            return last>1 && text[last+1]==='(';
        })());

        const end=tokenBoundary(analysis.syntax.tokens.positions,offset-(position.column-word.startColumn));
        const binding=!existingParen && bindingContext(analysis,model,end);
        if (binding) return bindingSuggestions(monaco,model,analysis,binding,range,
            model.getLineContent(position.lineNumber).slice(word.endColumn-1));

        const expected=expectedValue(analysis,model,end);
        if (!existingParen && expected?.callback) {
            return bindingSuggestions(monaco,model,analysis,expected.callback,range,'');
        }
        if (contextTrigger && !expected) return {suggestions:[],suppressed:true};
        const order=expected && valueOrdering(analysis,expected,end);
        // An ambiguous overload provides no safe expected type. In a value
        // position order locals by recency without claiming an exact match.
        const tokens=analysis.syntax.tokens;
        let fallbackStop;
        if (!expected && analysis.scope && ['(',',','=','return'].includes(tokens.text[end-1])) {
            const start=tokens.text[end-1]==='(' ? chainStart(tokens,end-2) : end-1;
            // The receiver in account.Save( is not evidence that account is
            // the best argument. Measure distance before the receiver chain.
            fallbackStop=tokens.positions[start]?.offset;
        }
        let preferred;
        function rankedList() {
            // Monaco also ranks by word distance. Keep its prefix filtering
            // and other completion contexts, but preselect our best type match.
            if (preferred) preferred.preselect=true;
            return {suggestions};
        }
        function promote(item,type,priority) {
            if (!expected || item.label===expected.exclude) return;
            const widen=expected.type==='long' && type==='int' && priority<=2;
            if (!widen && type!==expected.type) return;
            item.detail=`匹配${expected.source} · ${item.detail && item.detail!=="var" ? item.detail : type}`;
            if (widen) item.detail+=' · 可扩宽为 long';
            item.sortText=(widen ? '001' : '000')+order(item,priority)+'_'+item.label;
            if (!preferred || item.sortText<preferred.sortText) preferred=item;
        }

        function pushUnique(item) {
            const key = (item.label || "") + "::" + (item.kind || 0);
            const existing = seen.get(key);
            if (existing) return existing;
            const copy = { ...item };
            seen.set(key, copy);
            suggestions.push(copy);
            return copy;
        }

        // Merge LSP edits before adding local details and expected-type ordering.
        if (Array.isArray(lspItems) && lspItems.length > 0) {
            for (const item of lspItems) {
                pushUnique(item);
            }
        }

        function addMembers(resolved,bare,sources) {
            if (!resolved) return;
            const added = new Set();
            for (const m of resolved.members) {
                const isMethod = m.kind === "method";
                if (added.has(m.name)) continue;
                if (bare && analysis.scope.bindings.has(m.name)) continue;
                added.add(m.name);
                const group=isMethod && methodGroup(resolved,m.name);
                // A single list item represents every overload. A common return
                // type is required, and recursion should not become the default.
                const valueType=isMethod ? m.ret : m.type;
                const match=expected && (valueType===expected.type || (!isMethod && valueType==='int' && expected.type==='long')) && !m.modifiers?.includes('event') &&
                    (isMethod ? group.length && group.every(x=>x.ret===m.ret && !x.modifiers?.includes('async')) &&
                        !(m.owner===analysis.owner?.name && m.name===analysis.scope?.method.name) : !existingParen);
                const detail = isMethod ? `${m.ret || "void"} ${resolved.typeName}.${m.name}${m.sig || "()"}` :
                    `${m.type || "object"} (${resolved.typeName})`;
                const item = pushUnique({
                    label: m.name,
                    kind: mapMemberKind(monaco, m.kind),
                    detail,
                    documentation: { value: m.doc || "" },
                    insertText: m.name,
                    sortText: (bare ? "1_" : "0_") + m.name,
                    range
                });
                if (m.specialized || m.sdk || sources?.size > 1) item.detail = detail;
                const callback=callbackSignature(m,analysis,model);
                if (callback) item.detail=`${m.modifiers?.includes('event')?'事件':'委托'} · ${callback.ret} ${resolved.typeName}.${m.name}${callback.sig}`;
                if (m.docs) item.documentation = documentation(m.docs);
                if (match) promote(item,valueType,isMethod ? (group.some(x=>!x.params.length)?3:4) : 2);
                if (!isMethod) continue;
                if (group.length > 1) {
                    item.detail = `${item.detail} · ${group.length} 个重载`;
                    item.documentation = { isTrusted:false, value: group.map(x => "```zan\n" +
                        `${x.ret} ${x.name}${x.sig}` + "\n```\n\n" + documentation(x.docs).value).join("\n\n") };
                }
                // Keep server edits/snippets intact. Enrich plain LSP method names with the local call snippet.
                if (existingParen || item.insertTextRules || item.keepServerEdit || (item.insertText && item.insertText !== m.name)) continue;
                const hasParams = group.some(x => x.params.length > 0);
                // A return-only type parameter cannot be inferred from the value arguments.
                const explicit=group.length===1 && m.parameters?.some(name=>
                    !m.params.some(p=>p.type.split(/\W+/).includes(name)));
                const placeholders=explicit ? m.parameters.map((name,i)=>'${'+(i+1)+':'+name+'}') : [];
                item.insertText=m.name+genericSuffix(placeholders)+(hasParams ? '($'+(placeholders.length+1)+')$0' : '()$0');
                item.insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
                if (hasParams) item.command = { id: "editor.action.triggerParameterHints", title: "显示参数提示" };
            }
        }

        // Case A: Member access completion (`foo.bar` or `Form.`)
        const memberMatch = /\.\s*\w*$/.exec(linePrefix);
        if (memberMatch && !/^\s*using\s+/.test(linePrefix)) {
            const field=monaco.languages.CompletionItemKind.Field;
            const overload=suggestions.some(item=>item.kind===field) ? {} : null;
            const resolved = receiver(memberPrefix(linePrefix.slice(0,memberMatch.index+1),analysis,position.lineNumber),analysis,0,overload);
            // A server may return the union of two same-named types. Discard
            // members exclusive to the other declaration or hidden by access rules.
            const receiverName = typeRef(resolved?.typeName)?.name.split('.').at(-1);
            const sources = classFiles.get(receiverName);
            if ((!analysis.owner || analysis.scope?.method.modifiers.includes('static')) && /\b(?:this|base)\s*\??\.\s*\w*$/.test(linePrefix)) {
                return {suggestions:[],suppressed:true};
            }
            if (resolved?.hidden && suggestions.length) {
                const available = new Set(resolved.members.map(m=>m.name));
                const others = new Set([...resolved.hidden].filter(name=>!available.has(name)));
                for (const entry of sdk.types.get(receiverName) || []) {
                    for (const m of entry.cls.members) if (!available.has(m.name)) others.add(m.name);
                }
                for (const entry of sources || []) {
                    for (const m of entry.classes.get(receiverName).members) if (!available.has(m.name)) others.add(m.name);
                }
                const siblings=otherOverloadFields(overload,resolved,analysis,available);
                for (let i=suggestions.length-1;i>=0;i--) {
                    const item=suggestions[i];
                    if (others.has(item.label) || (item.kind===field && item.detail && siblings?.get(item.label)===item.detail &&
                        !item.keepServerEdit && !item.additionalTextEdits && !item.insertTextRules && !item.command &&
                        (!item.filterText || item.filterText===item.label) &&
                        (!item.insertText || item.insertText===item.label))) suggestions.splice(i,1);
                }
            }
            addMembers(resolved,false,sources);
            return rankedList();
        }

        // Case B: `using ` namespace completion
        if (/^\s*using\s+[A-Za-z0-9_.]*$/.test(linePrefix)) {
            const namespaces = [
                { ns: "Zan.Gui", doc: "Zan 原生跨平台桌面窗口与控件库" },
                { ns: "Zan.Net", doc: "HTTP/TCP 网络通信库" },
                { ns: "Zan.Json", doc: "JSON 序列化与解析库" },
                { ns: "Zan.IO", doc: "文件系统与流操作库" },
                { ns: "Zan.Collections", doc: "泛型集合与算法库" },
                { ns: "Zan.Threading", doc: "多线程与并发原语" },
                { ns: "Zan.Testing", doc: "单元测试断言框架" }
            ];
            const project = new Set(Array.from(workspaceIndex.values(), entry => entry.namespace).filter(Boolean));
            for (const ns of sdk.namespaces) namespaces.push({ns,doc:"本机 SDK 与依赖包源码"});
            for (const ns of availablePackages) namespaces.push({ns,doc:"本机可用依赖包，导入后加载公开声明"});
            for (const ns of project) namespaces.push({ns, doc:"当前工程命名空间"});
            const suffix = model.getLineContent(position.lineNumber).slice(position.column - 1);
            const tail = /^[\w.]*/.exec(suffix)[0];
            const semicolon = /^\s*;/.test(suffix.slice(tail.length)) ? "" : ";";
            const existing = new Set(analysis.syntax.meta.imports.filter(u=>u.line !== position.lineNumber).map(u=>u.name));
            for (const item of namespaces) {
                if (existing.has(item.ns) || item.ns === analysis.syntax.meta.namespace) continue;
                pushUnique({
                    label: item.ns,
                    kind: monaco.languages.CompletionItemKind.Module,
                    detail: project.has(item.ns) ? "工程命名空间" : "Zan 命名空间",
                    documentation: { value: item.doc },
                    insertText: item.ns + semicolon,
                    sortText: "0_" + item.ns,
                    range: { ...range, endColumn: position.column + tail.length, startColumn: linePrefix.match(/^\s*using\s+/)[0].length + 1 }
                });
            }
            return { suggestions };
        }

        // Case C: General identifier / snippet / stdlib / local symbol completion
        // Unqualified names resolve to the innermost local. Keep the field
        // available under this., and keep the server's explicit insertion edits.
        const kinds = monaco.languages.CompletionItemKind;
        if (analysis.scope) for (let i=suggestions.length-1;i>=0;i--) {
            const item = suggestions[i];
            if ((analysis.scope.initializing.has(item.label) && !analysis.scope.bindings.has(item.label)) ||
                (analysis.scope.bindings.has(item.label) && [kinds.Field,kinds.Property].includes(item.kind))) suggestions.splice(i,1);
        }
        // The file-wide regex list cannot identify the declaring class and
        // misses fields without an explicit access modifier. Use the scoped
        // catalog even when the surrounding expression has no known type.
        const implicitOwner=analysis.scope && resolveMembersForIdentifier(analysis.owner.name,analysis,
            analysis.scope.method.modifiers.includes('static') ? true : undefined);
        addMembers(implicitOwner,true);
        for (const sym of analysis.topSymbols) {
            if (implicitOwner && ['field','property','method'].includes(sym.kind)) continue;
            if (analysis.scope?.initializing.has(sym.name) && !analysis.scope.bindings.has(sym.name)) continue;
            if (sym.htmlOwner && (sym.htmlOwner!==analysis.owner?.name || analysis.scope?.method.modifiers.includes('static'))) continue;
            const item = pushUnique({
                label: sym.name,
                kind: mapMemberKind(monaco, sym.kind),
                detail: sym.detail || sym.kind,
                insertText: sym.name,
                sortText: "1_" + sym.name,
                range
            });
            const binding = analysis.scope?.bindings.get(sym.name);
            if (binding) {
                const doc = binding.kind === 'parameter' && analysis.scope.method.docs?.params[sym.name];
                if (doc) item.documentation = {value:escapeDoc(doc),isTrusted:false};
                if (!item.detail || sym.detail !== 'var') item.detail = sym.detail;
                item.sortText = '00_' + sym.name;
                if(fallbackStop!=null){
                    const stop=fallbackStop;
                    const use=binding.uses[tokenBoundary(binding.uses,stop)-1];
                    const last=use?.offset ?? binding.initializerEnd?.offset ?? binding.declaration.offset;
                    item.sortText='00_'+String(Math.max(0,stop-last)).padStart(10,'0')+'_'+sym.name;
                }
                if (expected && !existingParen) promote(item,variableType(sym.name,analysis),1);
            }
        }

        // 1b) Cross-file workspace classes/structs/enums/interfaces
        workspaceIndex.forEach((entry) => {
            if (!entry.classes) return;
            entry.classes.forEach((clsObj, clsName) => {
                if (!window.ZanRelations.inPartialTarget(clsObj.declaration,analysis.syntax.meta)) return;
                if (sdkClass(clsName,analysis)) return;
                if (classFiles.get(clsName)?.size > 1) {
                    const preferred = findWorkspaceClass(clsName, analysis);
                    if (preferred && preferred.path !== entry.path) return;
                }
                pushUnique({
                    label: clsName,
                    kind: monaco.languages.CompletionItemKind.Class,
                    detail: "工作区类型 (" + entry.path + ")",
                    documentation: clsObj.docs ? documentation(clsObj.docs) : { value: "定义于 `" + entry.path + "`，包含 " + clsObj.members.length + " 个成员。" },
                    insertText: clsName,
                    sortText: "1b_" + clsName,
                    range
                });
            });
        });

        // 2) VS C#-style Snippets
        for (const sn of ZAN_SNIPPETS) {
            pushUnique({
                label: sn.label,
                kind: monaco.languages.CompletionItemKind.Snippet,
                detail: sn.detail,
                documentation: { value: sn.doc },
                insertText: sn.insertText,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                sortText: "2_" + sn.label,
                range
            });
        }

        // 3) Stdlib & Zan.Gui Types
        for (const name of visibleLibraryNames(analysis.syntax.meta)) {
            const entry = sdkClass(name,analysis);
            if (!entry) continue;
            const type=entry.cls.declaration;
            const suffix=type.parameters.length ? '<'+type.parameters.join(', ')+'>' : '';
            pushUnique({label:name, kind:monaco.languages.CompletionItemKind.Class,
                detail:`${entry.packageName || 'SDK'} · ${entry.namespace ? entry.namespace+'.' : ''}${name}${suffix}`,
                documentation:documentation(type.docs),insertText:name,sortText:'3_'+name,range});
        }
        for (const typeName of Object.keys(TYPE_CATALOG)) {
            if (hasSourceCatalog(typeName)) continue;
            const entry = TYPE_CATALOG[typeName];
            pushUnique({
                label: typeName,
                kind: monaco.languages.CompletionItemKind.Class,
                detail: "Zan 标准/GUI 类型",
                documentation: { value: entry.doc },
                insertText: typeName,
                sortText: "3_" + typeName,
                range
            });
        }

        // 4) Primitives & Keywords
        for (const p of ZAN_PRIMITIVES) {
            pushUnique({
                label: p,
                kind: monaco.languages.CompletionItemKind.Keyword,
                detail: "内置基础类型",
                insertText: p,
                sortText: "4_" + p,
                range
            });
        }
        for (const kw of ZAN_KEYWORDS) {
            const item = pushUnique({
                label: kw.label,
                kind: monaco.languages.CompletionItemKind.Keyword,
                detail: kw.detail,
                documentation: { value: kw.doc },
                insertText: kw.label,
                sortText: "5_" + kw.label,
                range
            });
            if (expected && !existingParen && literalType(kw.label)) promote(item,literalType(kw.label),5);
        }
        if (contextTrigger && !preferred) return {suggestions:[],suppressed:true};
        return rankedList();
    }

    function provideHover(monaco, model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;

        const line = model.getLineContent(position.lineNumber);
        const beforeWord = line.slice(0, word.startColumn - 1);
        const analysis = analyzeModel(model, position);

        // Check qualified members and implicit inherited library calls.
        const resolved = beforeWord.trimEnd().endsWith(".") ?
            receiver(memberPrefix(beforeWord,analysis,position.lineNumber),analysis) : implicitCall(analysis,position,word);
        if (resolved) {
            const {args,type} = invocationAt(analysis,position,word);
            const group = args ? callMethods(resolved,type,args,analysis) : methodGroup(resolved, word.word);
            if (args && !group.length && (type!==word.word || resolved.members.some(m=>m.name===word.word && m.parameters?.length))) return null;
            const selected = args && selectOverload(group, args);
            if (!selected && group.length > 1) {
                return { hasSourceDocs:!!resolved.sdk, range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                    contents: [{ value: "```zan\n" + group.map(m => `${m.ret} ${resolved.typeName}.${m.name}${m.sig}`).join("\n") + "\n```" }] };
            }
            const m = selected || resolved.members.find((item) => item.name === word.word);
            if (m) {
                const sig = m.kind === "method"
                    ? `${m.ret || "void"} ${resolved.typeName}.${m.name}${m.sig || "()"}`
                    : `${m.type || "object"} ${resolved.typeName}.${m.name}`;
                const contents = [{ value: "```zan\n" + sig + "\n```" }, m.docs ? documentation(m.docs) : { value: m.doc || "" }];
                if ((m.docs || m.sdk) && m.path && m.line) {
                    if (m.builtin) contents.push({value:'编译器内建 · F12 查看只读签名',isTrusted:false});
                    else contents.push({value: escapeDoc(m.path) + ' · 第 ' + m.line + ' 行', isTrusted:false});
                }
                return {
                    range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                    hasSourceDocs: !!(m.docs || m.htmlControl || m.sdk), specialized:m.specialized, contents
                };
            }
        }

        // Type catalog hover
        const unqualified=!beforeWord.trimEnd().endsWith('.') && !analysis.varTypes.has(word.word);
        const entry = unqualified && sdkClass(word.word,analysis);
        if (entry) {
            const type = entry.cls.declaration;
            const suffix = type.parameters.length ? '<'+type.parameters.join(', ')+'>' : '';
            return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),
                hasSourceDocs:true,contents:[{value:'```zan\n'+type.kind+' '+[entry.namespace,type.name].filter(Boolean).join('.')+suffix+'\n```'},
                    documentation(type.docs),{value:escapeDoc(entry.path)+' · 第 '+type.line+' 行',isTrusted:false}]};
        }
        if (unqualified && !analysis.classes.has(word.word) && !classFiles.has(word.word)) {
            const builtin=builtinClass(word.word);
            if (builtin) {
                const {args,ctor,type}=invocationAt(analysis,position,word);
                const view=ctor && args && resolveMembersForIdentifier(type,analysis);
                const selected=view && selectOverload(view.constructors,args);
                const declaration=builtin.cls.declaration;
                const suffix=declaration.parameters.length ? '<'+declaration.parameters.join(', ')+'>' : '';
                const label=selected ? view.typeName+selected.sig : declaration.name==='String' ? 'string' : declaration.name+suffix;
                return {range:new monaco.Range(position.lineNumber,word.startColumn,position.lineNumber,word.endColumn),
                    hasSourceDocs:true,contents:[{value:codeExample(label)},{value:'编译器内建 · F12 查看只读签名',isTrusted:false}]};
            }
        }
        if (!builtinClass(word.word) && !hasSourceCatalog(word.word) && Object.hasOwn(TYPE_CATALOG, word.word)) {
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\nclass " + word.word + "\n```" },
                    { value: TYPE_CATALOG[word.word].doc }
                ]
            };
        }

        // Local variable inferred type hover
        const t = variableType(word.word, analysis);
        if (t) {
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\n" + t + " " + word.word + "\n```" },
                    { value: "当前文件局部变量 / 字段（即时类型推断）" }
                ]
            };
        }

        // Keyword hover
        const kw = ZAN_KEYWORDS.find((k) => k.label === word.word);
        if (kw) {
            return {
                range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
                contents: [
                    { value: "```zan\n" + kw.label + "\n```" },
                    { value: kw.detail + " — " + kw.doc }
                ]
            };
        }

        return null;
    }

    // Tokens include the current incomplete line. Locate the innermost open call
    // without treating delimiters in comments, strings or nested calls as separators.
    function provideSignatureHelp(monaco, model, position) {
        const analysis = analyzeModel(model, position);
        const tokens = analysis.syntax.tokens;
        const { text, positions, pair } = tokens;
        const end = tokenAtPosition(positions,position.lineNumber,position.column);
        let open = end - 1;
        for (; open >= 0; --open) {
            if (pair[open] < open) { open = pair[open]; continue; }
            if ([";", "{"].includes(text[open])) return null;
            if (text[open] === "(") break;
        }
        if (open < 1) return null;
        const call = callSignatures(analysis,model,open);
        if (!call) return null;
        const {name,owner} = call;
        const args = argumentsOf(tokens, open + 1, end, analysis);
        if (text[end - 1] === ",") args.push(null);
        const methods=bindMethods(call.methods,args,call.explicit,true);
        if (!methods.length) return null;
        const ties=owner?.split ? [] : null;
        const resolved = selectOverload(methods,args,true,ties);
        if (ties?.length && args.every(Boolean) && ties.every(m=>m.params.length===args.length)) return null;
        const selected = resolved || methods.find(m => m.params.length >= args.length) || methods[0];
        const signatures = methods.map(m => ({
            label: (m.ctor ? owner.typeName : (m.ret || "void") + " " + owner.typeName + "." + name) + m.sig,
            documentation: m.docs ? documentation(m.docs, false) : m.doc || "",
            parameters: m.params.map(p => ({ label: p.label || p.type + " " + p.name,
                documentation: m.docs?.params[p.name] }))
        }));
        return {
            hasSourceDocs: methods.some(m=>m.docs || m.sdk), specialized:methods.some(m=>m.specialized),
            exactOverload: methods.length > 1 && !!resolved && args.length > 0 && args.every(Boolean),
            value: { signatures, activeSignature: methods.indexOf(selected),
                activeParameter: Math.max(0, Math.min(args.length - 1, selected.params.length - 1)) },
            dispose: () => {}
        };
    }

    window.ZanIntelliSense = {
        TYPE_CATALOG,
        createSdkIndex, setPackageIndexes, workspaceImports, libraryMembers, libraryType, uniqueLibraryType, parameterDelegate, sdkFile: path=>sdk.files.get(sdkKey(path)) || builtins.files.get(sdkKey(path)),
        inferredType(model,binding) {
            if (!binding.inferred) return null;
            if (typeof binding.type==='string') return binding.type;
            const point=binding.declaration;
            const scope=analyzeModel(model,{lineNumber:point.line,column:point.column});
            return variableType(binding.name,{...scope,requireKnownType:true,varTypes:new Map(scope.varTypes)},0);
        },
        provideCompletions,
        provideHover, symbolHover, localAt, localHover, isCodeWord, tokenAtPosition,
        bindModelPath: (model,path) => modelPaths.set(model,path),
        syntaxForModel: (model, path) => modelAnalysis(model, path).syntax,
        provideSignatureHelp,
        indexWorkspaceFile,
        indexedDigest: path => indexedSource(path)?.digest,
        matchingSource(path, digest) {
            const entry = indexedSource(path);
            if (digest && entry?.digest === digest) return entry.source;
        },
        removeWorkspaceFile,
        clearWorkspaceIndex, retainWorkspaceFiles,
        findDefinition, definitionAt, searchSymbols, resolveSearchSymbol
    };
})();
