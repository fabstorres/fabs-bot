import { SHORTCUTS } from "../shortcuts";
import { Modal } from "./Modal";
import { Kbd } from "@/components/ui/kbd";

export function ShortcutsDialog() {
  return (
    <Modal title="Keyboard shortcuts">
      <div className="flex flex-col gap-6">
        {SHORTCUTS.map(({ title, items }) => (
          <section key={title} aria-label={title}>
            <h3 className="mb-1 text-sm text-muted-foreground">{title}</h3>
            <ul className="divide-y">
              {items.map(({ label, keys }) => (
                <li key={label} className="flex items-center justify-between gap-4 py-2.5 text-[15px]">
                  {label}
                  <span className="flex flex-none gap-1">
                    {keys.map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
