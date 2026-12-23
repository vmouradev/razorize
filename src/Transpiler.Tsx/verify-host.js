export function hostFiles({ name, scope, hasStyle, component }) {
  return new Map([
    ["samples/Gallery/App.razor", `@page "/"
@using Microsoft.AspNetCore.Components.Web

<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <base href="/" />
    <title>${name}</title>
    <link rel="icon" href="data:," />
${hasStyle ? `    <link id="verify-library" rel="stylesheet" href="_content/${scope}/${scope}.css" />\n` : ""}</head>
<body>
    <main data-verify><Showcase @rendermode="RenderMode.InteractiveServer" /></main>
    <script>
        window.verifyHost = {
            connect(host) {
                verify.update = (instance, values) => host.invokeMethodAsync("Update", instance, values);
                verify.mount = () => host.invokeMethodAsync("Mount");
                verify.unmount = () => host.invokeMethodAsync("Unmount");
                verify.settle = () => host.invokeMethodAsync("Settle");
                return { component: verify.component, instances: verify.instances };
            }
        };
    </script>
    <script src="_framework/blazor.web.js"></script>
</body>
</html>
`],
    ["samples/Gallery/Showcase.razor", `@using System.Text.Json
@using Microsoft.JSInterop
@implements IDisposable
@inject IJSRuntime Script

@for (var i = 0; i < instances.Count; i++)
{
    <DynamicComponent @key="i" Type="@(type!)" Parameters="@instances[i]" />
}

@code {
    private sealed record Setup(string Component, Dictionary<string, JsonElement>[] Instances);

    private Type? type;
    private List<Dictionary<string, object?>> instances = [];
    private List<Dictionary<string, object?>> removed = [];
    private DotNetObjectReference<Showcase>? self;
    private bool isConnected;
    private bool isReady;

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            self = DotNetObjectReference.Create(this);
            var setup = await Script.InvokeAsync<Setup>("verifyHost.connect", self);
            type = typeof(${component}).Assembly.GetType(setup.Component, throwOnError: true)!;
            instances = setup.Instances.Select((values, index) => Create(values, index)).ToList();
            isConnected = true;
            StateHasChanged();
        }
        else if (isConnected && !isReady)
        {
            isReady = true;
            await Script.InvokeVoidAsync("verify.ready");
        }
    }

    private Dictionary<string, object?> Create(Dictionary<string, JsonElement> values, int index)
    {
        var result = new Dictionary<string, object?>();
        foreach (var property in type!.GetProperties())
        {
            var name = property.Name;
            if (property.PropertyType == typeof(EventCallback))
            {
                result[name] = EventCallback.Factory.Create(this, () => Emit(index, name, null));
            }
            else if (property.PropertyType == typeof(EventCallback<bool>))
            {
                result[name] = EventCallback.Factory.Create<bool>(this, value => Emit(index, name, value));
            }
        }
        Apply(result, values);
        return result;
    }

    private void Apply(Dictionary<string, object?> target, Dictionary<string, JsonElement> values)
    {
        foreach (var (name, value) in values)
        {
            var property = type!.GetProperty(name) ?? throw new InvalidOperationException($"Parameter '{name}' does not exist.");
            target[name] = property.PropertyType == typeof(RenderFragment)
                ? (RenderFragment)(builder => builder.AddContent(0, value.GetString()))
                : value.Deserialize(property.PropertyType);
        }
    }

    private Task Emit(int index, string name, bool? value) => Script.InvokeVoidAsync("verify.emit", index, name, value).AsTask();

    [JSInvokable]
    public void Update(int instance, Dictionary<string, JsonElement> values)
    {
        instances[instance] = new(instances[instance]);
        Apply(instances[instance], values);
        StateHasChanged();
    }

    [JSInvokable]
    public void Unmount()
    {
        (removed, instances) = (instances, []);
        StateHasChanged();
    }

    [JSInvokable]
    public void Mount()
    {
        instances = removed;
        StateHasChanged();
    }

    [JSInvokable]
    public Task Settle() => InvokeAsync(() => { });

    public void Dispose() => self?.Dispose();
}
`]
  ]);
}
