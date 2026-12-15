import { Kbd } from "../ui/Kbd";
import { Icone } from "../ui";

/** Inbox center with no open conversation: prompts to pick one in the queue. */
export function CentroVazio() {
  return (
    <div className="grid flex-1 place-items-center bg-bg px-8">
      <div className="max-w-[40ch] text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-card border border-line bg-surface text-fg-faint [box-shadow:var(--shadow-card)]">
          <Icone nome="inbox" tamanho={22} />
        </span>
        <h2 className="mt-4 text-[15px] font-semibold text-fg">Pick a conversation from the queue</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-fg-dim">
          Whoever has waited longest is at the top. Open a conversation to read, reply and see the client panel.
        </p>
        <p className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[12.5px] text-fg-faint">
          <span className="inline-flex items-center gap-1.5">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd>
            move through queue
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>↵</Kbd>
            open
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Kbd>U</Kbd>
            next unread
          </span>
        </p>
      </div>
    </div>
  );
}
