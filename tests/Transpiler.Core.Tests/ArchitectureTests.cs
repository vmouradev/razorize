using System.Reflection;
using Transpiler.Core.Expressions;

namespace Transpiler.Core.Tests;

public sealed class ArchitectureTests
{
    private static readonly Assembly CoreAssembly = typeof(Expression<>).Assembly;

    [Fact]
    public void ExpressionsLayerDoesNotDependOnAnalysis()
    {
        var expressionTypes = CoreAssembly.GetTypes()
            .Where(type => type.Namespace == "Transpiler.Core.Expressions");

        var violations = new List<string>();

        foreach (var type in expressionTypes)
        {
            foreach (var referencedType in CollectReferencedTypes(type))
            {
                if (referencedType.Namespace?.StartsWith("Transpiler.Core.Analysis", StringComparison.Ordinal) == true)
                {
                    violations.Add($"{type.Name} -> {referencedType.FullName}");
                }
            }
        }

        Assert.True(
            violations.Count == 0,
            "Transpiler.Core.Expressions must remain independent from Transpiler.Core.Analysis. " +
            "Move analysis operations to a Visitor in Transpiler.Core.Analysis. " +
            $"Violations: {string.Join(", ", violations)}");
    }

    [Fact]
    public void CoreAssemblyDoesNotDependOnUiFrameworks()
    {
        string[] forbiddenPrefixes =
        [
            "Microsoft.AspNetCore",
            "Microsoft.JSInterop",
            "System.Windows.Forms",
            "PresentationFramework"
        ];

        var violations = CoreAssembly.GetReferencedAssemblies()
            .Select(reference => reference.Name ?? string.Empty)
            .Where(name => forbiddenPrefixes.Any(prefix => name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
            .ToList();

        Assert.True(
            violations.Count == 0,
            "Transpiler.Core must remain a pure framework-free IR core. " +
            "Keep framework integrations in dedicated reader or generator projects. " +
            $"Forbidden references: {string.Join(", ", violations)}");
    }

    [Fact]
    public void ConcreteExpressionsAreSealed()
    {
        var unsealed = CoreAssembly.GetTypes()
            .Where(type => type.IsClass && !type.IsAbstract && InheritsFromOpenGeneric(type, typeof(Expression<>)))
            .Where(type => !type.IsSealed)
            .Select(type => type.Name)
            .ToList();

        Assert.True(
            unsealed.Count == 0,
            "Every concrete Expression<T> subtype must be sealed so the Visitor contract stays closed and predictable. " +
            $"Mark as sealed: {string.Join(", ", unsealed)}");
    }

    [Fact]
    public void CoreBooleanMembersAvoidPortuguesePrefixEh()
    {
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
        var violations = new List<string>();

        foreach (var type in CoreAssembly.GetTypes())
        {
            foreach (var property in type.GetProperties(flags))
            {
                if (IsBooleanType(property.PropertyType) && StartsWithEh(property.Name))
                {
                    violations.Add($"{type.Name}.{property.Name}");
                }
            }

            foreach (var field in type.GetFields(flags))
            {
                if (!field.Name.Contains('<', StringComparison.Ordinal) && IsBooleanType(field.FieldType) && StartsWithEh(field.Name))
                {
                    violations.Add($"{type.Name}.{field.Name}");
                }
            }
        }

        Assert.True(
            violations.Count == 0,
            "Boolean members must use the Is prefix instead of Eh. " +
            $"Rename: {string.Join(", ", violations)}");
    }

    private static IEnumerable<Type> CollectReferencedTypes(Type type)
    {
        var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;

        if (type.BaseType is not null)
        {
            yield return type.BaseType;
        }

        foreach (var iface in type.GetInterfaces())
        {
            yield return iface;
        }

        foreach (var field in type.GetFields(flags))
        {
            yield return field.FieldType;
        }

        foreach (var property in type.GetProperties(flags))
        {
            yield return property.PropertyType;
        }

        foreach (var method in type.GetMethods(flags))
        {
            yield return method.ReturnType;
            foreach (var parameter in method.GetParameters())
            {
                yield return parameter.ParameterType;
            }
        }
    }

    private static bool InheritsFromOpenGeneric(Type type, Type openGenericBase)
    {
        var current = type.BaseType;
        while (current is not null)
        {
            if (current.IsGenericType && current.GetGenericTypeDefinition() == openGenericBase)
            {
                return true;
            }

            current = current.BaseType;
        }

        return false;
    }

    private static bool IsBooleanType(Type type) =>
        type == typeof(bool) || type == typeof(bool?);

    private static bool StartsWithEh(string name) =>
        name.Length > 2 && name.StartsWith("Eh", StringComparison.Ordinal) && char.IsUpper(name[2]);
}
