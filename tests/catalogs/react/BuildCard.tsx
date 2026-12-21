import { useState } from "react";

export function ActionButton({ open, toggle }: { open: boolean; toggle: () => void }) {
  return (
    <button type="button" aria-controls="steps" aria-expanded={open} onClick={toggle}>
      {open ? "Ocultar etapas" : "Ver etapas"}
    </button>
  );
}

export function Activity() {
  return <p role="status"><span aria-hidden="true" />Em andamento</p>;
}

export function Disclosure({ open }: { open: boolean }) {
  return <div id="steps" hidden={!open}>Preparando arquivos</div>;
}

export function BuildCard() {
  const [open, setOpen] = useState(false);
  return (
    <article>
      <h1>Publicação #128</h1>
      <Activity />
      <ActionButton open={open} toggle={() => setOpen(previous => !previous)} />
      <Disclosure open={open} />
    </article>
  );
}
