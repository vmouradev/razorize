namespace Transpiler.Runtime;

public static class JsKinds
{
    static readonly Dictionary<string, string> html = new()
    {
        ["a"] = "Anchor",
        ["audio"] = "Audio",
        ["button"] = "Button",
        ["canvas"] = "Canvas",
        ["details"] = "Details",
        ["dialog"] = "Dialog",
        ["div"] = "Div",
        ["fieldset"] = "FieldSet",
        ["form"] = "Form",
        ["h1"] = "Heading",
        ["h2"] = "Heading",
        ["h3"] = "Heading",
        ["h4"] = "Heading",
        ["h5"] = "Heading",
        ["h6"] = "Heading",
        ["hr"] = "HR",
        ["iframe"] = "IFrame",
        ["img"] = "Image",
        ["input"] = "Input",
        ["label"] = "Label",
        ["legend"] = "Legend",
        ["li"] = "LI",
        ["ol"] = "OList",
        ["optgroup"] = "OptGroup",
        ["option"] = "Option",
        ["output"] = "Output",
        ["p"] = "Paragraph",
        ["pre"] = "Pre",
        ["progress"] = "Progress",
        ["select"] = "Select",
        ["slot"] = "Slot",
        ["span"] = "Span",
        ["table"] = "Table",
        ["tbody"] = "TableSection",
        ["td"] = "TableCell",
        ["textarea"] = "TextArea",
        ["tfoot"] = "TableSection",
        ["th"] = "TableCell",
        ["thead"] = "TableSection",
        ["tr"] = "TableRow",
        ["ul"] = "UList",
        ["video"] = "Video"
    };
    static readonly Dictionary<string, string> svg = new()
    {
        ["circle"] = "Circle",
        ["clipPath"] = "ClipPath",
        ["defs"] = "Defs",
        ["ellipse"] = "Ellipse",
        ["filter"] = "Filter",
        ["foreignObject"] = "ForeignObject",
        ["g"] = "G",
        ["image"] = "Image",
        ["line"] = "Line",
        ["linearGradient"] = "LinearGradient",
        ["marker"] = "Marker",
        ["mask"] = "Mask",
        ["path"] = "Path",
        ["pattern"] = "Pattern",
        ["polygon"] = "Polygon",
        ["polyline"] = "Polyline",
        ["radialGradient"] = "RadialGradient",
        ["rect"] = "Rect",
        ["stop"] = "Stop",
        ["svg"] = "SVG",
        ["symbol"] = "Symbol",
        ["text"] = "Text",
        ["tspan"] = "TSpan",
        ["use"] = "Use"
    };

    public static string[] Of(string tag) => svg.TryGetValue(tag, out string? drawing) ? [$"SVG{drawing}Element", "SVGElement", "Element", "Node", "EventTarget"]
        : html.TryGetValue(tag, out string? name) ? [$"HTML{name}Element", .. name is "Audio" or "Video" ? (string[])["HTMLMediaElement"] : [], "HTMLElement", "Element", "Node", "EventTarget"]
        : ["HTMLElement", "Element", "Node", "EventTarget"];
}
