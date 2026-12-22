namespace Generated.Components;

public partial class EditItem : IDisposable
{
    public static int Disposals { get; private set; }

    public void Dispose() => Disposals++;
}
