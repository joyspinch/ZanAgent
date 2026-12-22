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


    window.ZanIntelliSenseCatalog = {
        ZAN_KEYWORDS,
        ZAN_PRIMITIVES,
        ZAN_SNIPPETS,
        CONTROL_BASE_MEMBERS,
        TYPE_CATALOG
    };
})();
