"""Builds the monster library from Open5e's open-licensed data.

Usage:
    git clone --depth 1 https://github.com/open5e/open5e-api.git /tmp/open5e
    python3 -I scripts/build-monsters.py /tmp/open5e/data/v2 public/monsters

Writes index.json (one line per monster, for searching) and one file per
source with the full stat blocks. Only sources under the CC-BY-4.0 or the OGL
1.0a are used; their notices are in public/monsters/CREDITS.md.
"""
import hashlib
import json
import os
import re
import sys

# Open5e document, folder, short label, licence. "tob" (2016) is left out:
# the 2023 edition replaces it.
SOURCES = [
    ("srd-2014", "wizards-of-the-coast/srd-2014", "SRD 5.1 (2014)", "CC-BY-4.0"),
    ("srd-2024", "wizards-of-the-coast/srd-2024", "SRD 5.2 (2024)", "CC-BY-4.0"),
    ("tob-2023", "kobold-press/tob-2023", "Tome of Beasts 1", "OGL-1.0a"),
    ("tob2", "kobold-press/tob2", "Tome of Beasts 2", "OGL-1.0a"),
    ("tob3", "kobold-press/tob3", "Tome of Beasts 3", "OGL-1.0a"),
    ("ccdx", "kobold-press/ccdx", "Creature Codex", "OGL-1.0a"),
    ("bfrd", "kobold-press/bfrd", "Black Flag", "CC-BY-4.0"),
    ("a5e-mm", "en-publishing/a5e-mm", "Monstrous Menagerie (A5E)", "OGL-1.0a"),
]

ABILITIES = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"]
SHORT = {"strength": "str", "dexterity": "dex", "constitution": "con", "intelligence": "int", "wisdom": "wis", "charisma": "cha"}
SKILLS = [
    "acrobatics", "animal_handling", "arcana", "athletics", "deception", "history", "insight", "intimidation",
    "investigation", "medicine", "nature", "perception", "performance", "persuasion", "religion",
    "sleight_of_hand", "stealth", "survival",
]
KINDS = {"ACTION": "actions", "BONUS_ACTION": "bonusActions", "REACTION": "reactions", "LEGENDARY_ACTION": "legendaryActions"}


def load(folder, name):
    path = os.path.join(folder, name)
    return json.load(open(path)) if os.path.exists(path) else []


def mod(score):
    return (score - 10) // 2


def dice(count, die, bonus):
    if not count or not die:
        return str(bonus) if bonus else None
    text = f"{count}{str(die).lower()}"
    if bonus:
        text += f" + {bonus}" if bonus > 0 else f" - {-bonus}"
    return text


def uses(action):
    kind, param = action.get("uses_type"), action.get("uses_param")
    if kind == "PER_DAY" and param:
        return {"perDay": int(param)}
    if kind in ("RECHARGE_ON_ROLL", "RECHARGE") and param:
        return {"recharge": int(param)}
    if kind in ("RECHARGE_AFTER_REST", "RECHARGE"):
        return {"rest": True}
    return None


def clean(obj):
    """Drop empty values to keep the files small."""
    if isinstance(obj, dict):
        out = {k: clean(v) for k, v in obj.items()}
        # 0 is a value (CR 0, a +0 save); only false, empty and missing go
        return {k: v for k, v in out.items() if not (v is None or v is False or (isinstance(v, (str, list, dict)) and not v))}
    if isinstance(obj, list):
        return [clean(v) for v in obj]
    return obj


def build_source(root, doc, folder, label):
    path = os.path.join(root, folder)
    creatures = load(path, "Creature.json")
    actions = load(path, "CreatureAction.json")
    attacks = load(path, "CreatureActionAttack.json")
    traits = load(path, "CreatureTrait.json")
    by_parent_actions, by_parent_traits, attacks_by_action = {}, {}, {}
    for a in actions:
        by_parent_actions.setdefault(a["fields"]["parent"], []).append(a)
    for t in traits:
        by_parent_traits.setdefault(t["fields"]["parent"], []).append(t)
    for a in attacks:
        attacks_by_action.setdefault(a["fields"]["parent"], []).append(a["fields"])

    out = []
    for c in creatures:
        f = c["fields"]
        if f.get("category") not in (None, "Monsters", "Creatures") and doc != "a5e-mm":
            pass  # keep NPCs and the like: they're stat blocks too
        # "srd-2024_goblin-warrior", "srd_aboleth" → the part after the prefix
        slug = c["pk"].split("_", 1)[1] if "_" in c["pk"] else c["pk"]
        abilities = {SHORT[a]: f.get(f"ability_score_{a}") or 10 for a in ABILITIES}
        saves = {}
        for a in ABILITIES:
            v = f.get(f"saving_throw_{a}")
            if v is not None and v != mod(abilities[SHORT[a]]):
                saves[SHORT[a]] = v
        skills = {s: f[f"skill_bonus_{s}"] for s in SKILLS if f.get(f"skill_bonus_{s}") is not None}
        cr = float(f.get("challenge_rating") or 0)
        m = {
            "id": f"{doc}:{slug}",
            "source": doc,
            "name": f["name"].strip(),
            "size": (f.get("size") or "medium").lower(),
            "type": (f.get("type") or "").lower(),
            "alignment": f.get("alignment"),
            "ac": f.get("armor_class"),
            "acNote": f.get("armor_detail"),
            "hp": f.get("hit_points"),
            "hitDice": (f.get("hit_dice") or "").replace(" ", "") or None,
            "speed": {
                "walk": f.get("walk"),
                "fly": f.get("fly"),
                "swim": f.get("swim"),
                "climb": f.get("climb"),
                "burrow": f.get("burrow"),
                "hover": f.get("hover"),
            },
            "abilities": abilities,
            "saves": saves,
            "skills": skills,
            "vulnerabilities": f.get("damage_vulnerabilities") or [],
            "resistances": f.get("damage_resistances") or [],
            "immunities": f.get("damage_immunities") or [],
            "vulnerabilityNote": f.get("damage_vulnerabilities_display"),
            "resistanceNote": f.get("damage_resistances_display"),
            "immunityNote": f.get("damage_immunities_display"),
            "conditionImmunities": f.get("condition_immunities") or [],
            "senses": {
                "darkvision": f.get("darkvision_range"),
                "blindsight": f.get("blindsight_range"),
                "tremorsense": f.get("tremorsense_range"),
                "truesight": f.get("truesight_range"),
                "telepathy": f.get("telepathy_range"),
                "passivePerception": f.get("passive_perception"),
            },
            "languages": f.get("languages_desc"),
            "cr": cr,
            "xp": f.get("experience_points_integer"),
            "proficiencyBonus": f.get("proficiency_bonus"),
            "initiative": f.get("initiative_bonus"),
            "traits": [],
        }
        # Displays only list "fire, poison"-style notes when they say more than the list
        for kind, note in (("vulnerabilities", "vulnerabilityNote"), ("resistances", "resistanceNote"), ("immunities", "immunityNote")):
            if m[note] and m[note].replace(" ", "") == ",".join(m[kind]).replace(" ", ""):
                m[note] = None
        for t in sorted(by_parent_traits.get(c["pk"], []), key=lambda t: t["fields"].get("name") or ""):
            m["traits"].append({"name": t["fields"]["name"], "desc": t["fields"].get("desc") or ""})
        groups = {}
        for a in sorted(by_parent_actions.get(c["pk"], []), key=lambda a: (a["fields"].get("order_in_statblock") or 0, a["fields"]["name"])):
            af = a["fields"]
            entry = {"name": af["name"], "desc": af.get("desc") or ""}
            u = uses(af)
            if u:
                entry["uses"] = u
            if af.get("legendary_action_cost") and af["legendary_action_cost"] != 1:
                entry["cost"] = af["legendary_action_cost"]
            atks = []
            for atk in attacks_by_action.get(a["pk"], []):
                damage = []
                main = dice(atk.get("damage_die_count"), atk.get("damage_die_type"), atk.get("damage_bonus") or 0)
                if main:
                    damage.append({"dice": main, "type": atk.get("damage_type")})
                extra = dice(atk.get("extra_damage_die_count"), atk.get("extra_damage_die_type"), atk.get("extra_damage_bonus") or 0)
                if extra:
                    damage.append({"dice": extra, "type": atk.get("extra_damage_type")})
                atks.append({
                    "toHit": atk.get("to_hit_mod"),
                    "reach": atk.get("reach"),
                    "range": atk.get("range"),
                    "longRange": atk.get("long_range"),
                    "spell": atk.get("attack_type") == "SPELL",
                    "damage": damage,
                })
            if atks:
                entry["attacks"] = atks
            groups.setdefault(KINDS.get(af.get("action_type"), "actions"), []).append(entry)
        m.update(groups)
        if m.get("legendaryActions"):
            m["legendaryCount"] = 3
        for t in m["traits"]:
            r = re.match(r"Legendary Resistance \((\d+)/Day", t["name"])
            if r:
                m["legendaryResistance"] = int(r.group(1))
        m = clean(m)
        # An attack always has a damage list, even an empty one
        for group in ("actions", "bonusActions", "reactions", "legendaryActions"):
            for a in m.get(group, []):
                for atk in a.get("attacks", []):
                    atk.setdefault("damage", [])
        out.append(m)
    out.sort(key=lambda m: m["name"].lower())
    return out


def main():
    root, dest = sys.argv[1], sys.argv[2]
    os.makedirs(dest, exist_ok=True)
    index = {"v": 1, "sources": [], "list": []}
    for i, (doc, folder, label, licence) in enumerate(SOURCES):
        monsters = build_source(root, doc, folder, label)
        index["sources"].append({"id": doc, "name": label, "license": licence, "count": len(monsters)})
        for m in monsters:
            index["list"].append([m["id"], m["name"], m.get("cr", 0), m.get("type", ""), m.get("size", "medium"), m.get("hp", 0), m.get("ac", 10), i])
        with open(os.path.join(dest, f"{doc}.json"), "w") as fh:
            json.dump({"v": 1, "source": doc, "monsters": monsters}, fh, separators=(",", ":"), ensure_ascii=False)
        print(f"{doc}: {len(monsters)} monsters")
    # Changes whenever the data does, so browsers know to refresh their copy
    digest = hashlib.sha1(json.dumps(index["list"], sort_keys=True).encode())
    for doc, *_ in SOURCES:
        digest.update(open(os.path.join(dest, f"{doc}.json"), "rb").read())
    index["version"] = digest.hexdigest()[:12]
    with open(os.path.join(dest, "index.json"), "w") as fh:
        json.dump(index, fh, separators=(",", ":"), ensure_ascii=False)
    print(f"{len(index['list'])} in all")


if __name__ == "__main__":
    main()
