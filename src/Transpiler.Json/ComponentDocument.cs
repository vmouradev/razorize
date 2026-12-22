using Transpiler.Core.Components;

namespace Transpiler.Json;

public sealed record ComponentDocument(
    int ComponentSchemaVersion,
    int ExpressionSchemaVersion,
    ComponentModule Module);
