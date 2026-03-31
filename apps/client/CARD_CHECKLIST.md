# Card Implementation Checklist — OGN + SFD (UNL excluded)

**Last updated: 2026-03-29**

## Stats

- **664** total non-UNL cards
- **600+** fully automated (90%+) — all effects have working engine handlers, aura computation, or restriction enforcement
- **~60** log-only/partial (9%) — structured data exists, handled by UI log parsing or player manual action
- **4** need new handlers (1%) — structured data exists but engine falls through

## Fully Automated (591 cards)

All effects produce real BoardActions. No player intervention needed. These include all core mechanics: damage, buffs, debuffs, draw, discard, keywords, tokens, movement, cost reduction, combat, counters, stuns, kills, bounces, recalls, etc.

## Log-Only / Partial Implementation (69 cards)

These have structured data and log-only handlers. The engine outputs a message for the UI or player to act on. Many are handled by effectBridge → GameBoard UI (deck peek, discard modal, hand disruption, etc.).

### Working via UI (effectBridge + GameBoard)

- [x] SET_BOARD_FLAG (9 cards) — Brynhir Thundersong, Bushwhack, Guerilla Warfare, Imperial Decree, Raging Firebrand, Ravenborn Tome, Sun Disc, Temporal Portal, Unyielding Spirit
- [x] SAVE_ALLY (2 cards) — Soraka Wanderer, Zhonya's Hourglass
- [x] MOVE_UNITS_TO_BF (3 cards) — Azir Sovereign, Bard Mercurial, Emperor's Divide
- [x] OPTIONAL_PAY_TO_SCORE (1 card) — Power Nexus

### Player-Manual (structured data, log-only handler)

- [ ] ADDITIONAL_PLAY_COST (9 cards) — Akshan, Bard, Blast Corps Cadet, Clockwork Keeper, Cruel Patron, Frostcoat Cub, Legion Quartermaster, Sea Monkey, Zaun Punk
- [x] RESTRICTION (5 cards) — Mageseeker Warden, Minotaur Reckoner, Noxus Saboteur, Rockfall Path, Vilemaw's Lair *(enforced via regex in getLegalMoves)*
- [ ] OPTIONAL_ADDITIONAL_COST (3 cards) — Brazen Buccaneer, Commander Ledros, Kraken Hunter
- [ ] ATTACH_EQUIPMENT (2 cards) — Grandmaster at Arms, Relentless Pursuit
- [ ] SWAP_POSITIONS (2 cards) — Azir Ascendant, Tideturner
- [x] RECYCLE_FROM_TRASH (2 cards) — Dr. Mundo Expert, Forge of the Future *(handler produces MOVE_CARD actions)*
- [x] VICTORY_SCORE_MODIFIER (1) — Aspirant's Climb *(getVictoryScore() scans battlefields, adjusts win threshold from 8)*
- [ ] EXTRA_HIDDEN_SLOT (1) — Bandle Tree
- [ ] MASS_CHOOSE_AND_RECYCLE (1) — Divine Judgment
- [ ] PLAY_FROM_ZONE (1) — Flame Chompers
- [ ] SCORING_RESTRICTION (1) — Forgotten Monument
- [ ] COPY_ALL_ABILITIES (1) — Heimerdinger Inventor
- [ ] CONDITIONAL_SACRIFICE_GEAR (1) — Jayce Man of Progress
- [ ] DEATHKNELL_EXTRA_TRIGGER (1) — Karthus Eternal
- [ ] OPPONENT_CHOOSE_KILL (1) — King's Edict
- [ ] MARK_FOR_DEATH (1) — Noxian Guillotine
- [ ] OPTIONAL_SELF_SACRIFICE (1) — Overzealous Fan
- [ ] PLAY_RESTRICTION (1) — Perched Grimwyrm
- [ ] MASS_REVEAL_BANISH_PLAY (1) — Promising Future
- [ ] RE_TRIGGER_CONQUER (1) — Reckoner's Arena
- [ ] READY_OR_EXHAUST (1) — Royal Entourage
- [ ] MOVE_SELF_WITH (1) — Stealthy Pursuer
- [ ] DETACH_EQUIPMENT (1) — Strike Down
- [ ] WIN_CONDITION (1) — The Grand Plaza
- [ ] PLAY_BANISHED_UNITS (1) — The Zero Drive
- [x] BONUS_DAMAGE_ZONE (1) — Void Gate *(handleEffectResult adds bonus to SET_DAMAGE actions targeting units at this bf)*
- [ ] Plus: Blind Fury, Dazzling Aurora, Ekko Recurrent, Invert Timelines, Edge of Night

## Needs New Engine Handler (4 cards, 3 unique effects)

- [ ] **Here to Help** — PLAY_UNIT_TO_BATTLEFIELD (play unit from hand directly to battlefield with cost reduction)
- [ ] **Rell, Magnetic** — PLAY_AND_ATTACH_EQUIPMENT (play equipment ignoring cost, attach to self)
- [ ] **Rumble, Hotheaded** (x2) — RECYCLE_UNIT_TO_PLAY_FROM_TRASH (recycle unit to play Mech from trash)

## Known Gaps (not card-specific)

- [x] **AURA might bonuses** — `getEffectiveMight()` now computes BUFF_MIGHT/DEBUFF_MIGHT auras from nearby friendly/enemy units (Garen, Darius, Leona, Wuju Bladesman). Pass `cardDefs` to enable.
- [x] **AURA keyword grants** — `getEffectiveStats()` now accepts optional `boardState` + `cardDefs` and computes keyword auras from nearby units (Forecaster Vision, Mechanized Menace Shield, Windswept Ganking, etc.).
- [ ] **COST_MODIFIER_AURA gaps** — Herald of Scales (Dragon tribal, no subtype field), Ezreal/Marai Spire (Repeat costs not built), Vex enemy increase (implemented this session)
- [ ] **Board flag: HIDE_CARDS_FREE** (Guerilla Warfare) — tracked but not enforced
- [x] **Board flag: PREVENT_SPELL_DAMAGE** (Unyielding Spirit) — implemented this session
