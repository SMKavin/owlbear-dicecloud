import type { CharacterStore } from "../../sheet/store";
import type { DCProp } from "../../dicecloud/types";
import { propTitle } from "../../dicecloud/normalize";
import { tidyNumber } from "../../engine/format";
import { Collapsible, Counter, Empty, Section } from "../components";
import { Cards, Controls } from "../Controls";
import { Markdown } from "../Markdown";
import { ShareButton } from "../ShareButton";
import { AddButton, RemoveButton } from "../AddDialog";

function ItemRow({ store, item, depth = 0 }: { store: CharacterStore; item: DCProp; depth?: number }) {
  const quantity = Number(item.quantity) || 0;
  const description = item.description?.value || item.description?.text;
  const canEquip = store.canWrite && item.type === "item";
  const name = quantity !== 1 && item.plural ? item.plural : propTitle(item);
  return (
    <Collapsible
      className="item-row"
      header={
        <div className="item-head" style={{ paddingLeft: depth * 12 }}>
          <span className="item-name">
            {item.type === "container" ? <b>{propTitle(item)}</b> : name}
            {item.requiresAttunement ? (
              store.canWrite ? (
                <label className="equip-toggle attune" title="Attuned">
                  <input type="checkbox" checked={!!item.attuned} onChange={(e) => store.setAttuned(item, e.target.checked)} />
                  <span className="small">attuned</span>
                </label>
              ) : (
                <span className={`tag ${item.attuned ? "" : "muted"}`} title={item.attuned ? "Attuned" : "Requires attunement"}>
                  {item.attuned ? "attuned" : "attune"}
                </span>
              )
            ) : null}
            {item.weight ? <span className="muted small"> {tidyNumber(item.weight * Math.max(quantity, 1))} lb</span> : null}
            <Controls store={store} of={item} />
          </span>
          <span className="item-controls">
            {item.type === "item" ? (
              <>
                {canEquip ? (
                  <label className="equip-toggle" title={item.equipped ? "Unequip" : "Equip"}>
                    <input type="checkbox" checked={!!item.equipped} onChange={(e) => store.equip(item, e.target.checked)} />
                    <span className="small">equipped</span>
                  </label>
                ) : null}
                {quantity !== 1 || item.showIncrement ? (
                  <Counter value={quantity} onChange={store.editable ? (v) => store.setQuantity(item, v) : undefined} label={propTitle(item)} />
                ) : null}
              </>
            ) : item.carriedWeight !== undefined ? (
              <span className="muted small">{tidyNumber(item.carriedWeight)} lb</span>
            ) : null}
          </span>
        </div>
      }
    >
      {description ? <Markdown text={description} /> : null}
      {item.value ? <p className="muted small">Value: {tidyNumber(item.value)} gp each</p> : null}
      <Cards of={item} />
      <div className="row-tools">
        {description ? <ShareButton store={store} prop={item} /> : <span />}
        <RemoveButton store={store} prop={item} noun={item.type === "container" ? "and everything in it" : undefined} />
      </div>
    </Collapsible>
  );
}

export function GearTab({ store }: { store: CharacterStore }) {
  const sheet = store.sheet!;
  const coinIds = new Set(sheet.coins.ids);
  const equipped = sheet.equipped.filter((i) => !coinIds.has(i._id));
  const carried = sheet.carried.filter((i) => !coinIds.has(i._id));
  const coins = (["pp", "gp", "ep", "sp", "cp"] as const).filter((k) => sheet.coins[k] > 0);
  const coinItems = sheet.coins.ids.map((id) => store.prop(id)).filter((p): p is DCProp => !!p);
  const nothing = !equipped.length && !carried.length && !sheet.containers.length && !coinItems.length;

  return (
    <div className="gear-tab">
      {store.editable ? (
        <div className="tab-toolbar">
          <AddButton store={store} kind="item" label="Add item" />
        </div>
      ) : null}
      {coinItems.length ? (
        <Section title="Coins" right={coins.length ? <span className="muted small">{coins.map((k) => `${sheet.coins[k]} ${k}`).join(" · ")}</span> : null}>
          {coinItems.map((c) => (
            <div className="tracker-row" key={c._id}>
              <span className="tracker-name">{propTitle(c)}</span>
              <Counter value={Number(c.quantity) || 0} onChange={store.editable ? (v) => store.setQuantity(c, v) : undefined} label={propTitle(c)} />
            </div>
          ))}
        </Section>
      ) : null}

      {equipped.length ? (
        <Section title="Equipped">
          {equipped.map((i) => (
            <ItemRow key={i._id} store={store} item={i} />
          ))}
        </Section>
      ) : null}

      {carried.length ? (
        <Section title="Carried">
          {carried.map((i) => (
            <ItemRow key={i._id} store={store} item={i} />
          ))}
        </Section>
      ) : null}

      {sheet.containers.map(({ container, items }) => (
        <Section
          key={container._id}
          title={propTitle(container)}
          right={
            <span className="row gap-s">
              <span className="muted small">
                {container.contentsWeight !== undefined ? `${tidyNumber(container.contentsWeight)} lb` : ""}
                {container.carried === false ? " · not carried" : ""}
              </span>
              <AddButton store={store} kind="item" label="Add" initialPlace={container._id} />
            </span>
          }
        >
          <Controls store={store} of={container} />
          <Cards of={container} />
          {items.length ? items.filter((i) => !coinIds.has(i._id)).map((i) => <ItemRow key={i._id} store={store} item={i} />) : <Empty>Empty</Empty>}
        </Section>
      ))}

      {nothing ? <Empty>No items on this character.</Empty> : null}

      {sheet.weightCarried !== undefined ? (
        <p className="muted small center">
          Carrying {tidyNumber(sheet.weightCarried)} lb{sheet.carryCapacity ? ` of ${tidyNumber(sheet.carryCapacity)} lb` : ""}
        </p>
      ) : null}
      {!store.canWrite && store.editable ? (
        <p className="hint center">Equipping items changes your stats, so it's done in DiceCloud (or log in to DiceCloud in the settings to do it here).</p>
      ) : null}
    </div>
  );
}
