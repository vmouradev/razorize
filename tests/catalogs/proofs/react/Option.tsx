type Props = {
  label: string;
  variant?: "plain" | "strong";
  disabled?: boolean;
  selected: boolean;
  onSelectedChange: (value: boolean) => void;
};

export function Option({ label, variant = "plain", disabled = false, selected, onSelectedChange }: Props) {
  return (
    <button type="button" className={variant === "strong" ? "option strong" : "option"} aria-pressed={selected}
      disabled={disabled} onClick={() => onSelectedChange(!selected)}>{label}</button>
  );
}
