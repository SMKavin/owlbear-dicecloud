import type { CharacterStore } from "../../sheet/store";
import { propTitle } from "../../dicecloud/normalize";
import { Collapsible, Empty, Section } from "../components";
import { Markdown } from "../Markdown";
import { ShareButton } from "../ShareButton";

export function FeaturesTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  return (
    <div className="features-tab">
      {sheet.classes.length ? (
        <Section title="Classes">
          <p className="def-line">
            {sheet.classes.map((c) => `${c.name} ${c.level || ""}`.trim()).join(" · ")}
            {sheet.level ? <span className="muted"> (level {sheet.level})</span> : null}
          </p>
        </Section>
      ) : null}
      <Section title="Features">
        {sheet.features.length ? (
          sheet.features.map((f) => {
            const summary = f.summary?.value || f.summary?.text;
            const description = f.description?.value || f.description?.text;
            return (
              <Collapsible
                key={f._id}
                className="feature-row"
                header={
                  <div className="feature-head">
                    <span className="action-name">{propTitle(f)}</span>
                    {summary ? <span className="feature-summary">{summary.length > 120 ? summary.slice(0, 117) + "…" : summary}</span> : null}
                  </div>
                }
              >
                {summary && summary.length > 120 ? <Markdown text={summary} /> : null}
                {description ? <Markdown text={description} className={summary ? "muted-md" : ""} /> : null}
                <ShareButton store={store} prop={f} />
              </Collapsible>
            );
          })
        ) : (
          <Empty>No features.</Empty>
        )}
      </Section>
      {sheet.buffs.length ? (
        <Section title="Active effects">
          {sheet.buffs.map((b) => (
            <Collapsible key={b._id} className="feature-row" header={<span className="action-name">{propTitle(b)}</span>}>
              <Markdown text={b.description?.value || b.description?.text || "No description."} />
              <ShareButton store={store} prop={b} />
            </Collapsible>
          ))}
        </Section>
      ) : null}
    </div>
  );
}

export function NotesTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const details = [
    sheet.race ? ["Race", sheet.race] : null,
    sheet.background ? ["Background", sheet.background] : null,
    sheet.alignment ? ["Alignment", sheet.alignment] : null,
    sheet.gender ? ["Gender", sheet.gender] : null,
    sheet.xp ? ["XP", String(sheet.xp)] : null,
  ].filter((d): d is string[] => !!d);
  return (
    <div className="notes-tab">
      {details.length ? (
        <Section title="Details">
          {details.map(([k, v]) => (
            <p key={k} className="def-line">
              <b>{k}:</b> {v}
            </p>
          ))}
        </Section>
      ) : null}
      <Section title="Notes">
        {sheet.notes.length ? (
          sheet.notes.map((n) => {
            const summary = n.summary?.value || n.summary?.text;
            const description = n.description?.value || n.description?.text;
            return (
              <Collapsible key={n._id} className="feature-row" defaultOpen={sheet.notes.length <= 2} header={<span className="action-name">{propTitle(n)}</span>}>
                {summary ? <Markdown text={summary} /> : null}
                {description ? <Markdown text={description} /> : null}
                <ShareButton store={store} prop={n} />
              </Collapsible>
            );
          })
        ) : (
          <Empty>No notes.</Empty>
        )}
      </Section>
    </div>
  );
}
