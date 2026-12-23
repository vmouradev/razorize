<script>
  import ActionButton from "./ActionButton.svelte";
  import Activity from "./Activity.svelte";
  import Disclosure from "./Disclosure.svelte";
  let open = $state(false);
  function toggle() {
    open = !open;
    document.dispatchEvent(new CustomEvent("panel-toggle", { detail: open }));
  }
</script>

<article>
  <h1>Publicação #128</h1>
  <Activity />
  <ActionButton {open} onToggle={toggle} />
  <Disclosure {open} />
</article>
