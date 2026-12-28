using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;

namespace Transpiler.Runtime;

[SupportedOSPlatform("browser")]
static partial class JsText
{
    [JSImport("globalThis.String.prototype.normalize.call")]
    public static partial string Normalize(string text, string form);
}
