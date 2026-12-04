---
name: unslop
description: Writing rules against AI-style text for everything written in this project, in English and German. Covers chat replies, README and docs, commit messages, code comments, UI strings and agent prompts. Use whenever writing or editing prose here.
---

# Unslop

Write plainly. Check every text against the rules below before it goes out, and rewrite what
breaks them. Keep the meaning and the intended tone.

Adapted from the `unslop` skill of pstack (https://github.com/backnotprop/pstack,
`skills/unslop/SKILL.md`), MIT License, Copyright (c) 2026 Lauren Tan. Rule numbers follow the
original; a missing number is a rule the original removed.

## Scope

- Applies to everything written in this project: replies to the operator, `README.md`,
  `docs/`, commit messages, code comments, UI strings, agent and MCP descriptions.
- Rule 13 applies to new and changed text only. Existing docs keep their dashes and parentheses
  until that text is edited anyway.
- Technical terms stay, even when a rule lists the word: "test harness", "surface" (a machining
  surface), "primitive" (a geometry primitive).
- Safety wording in `docs/safety.md`, the UI and the agent prompt stays exact. Never shorten a
  warning to make it read better.

## Wording

7. No AI vocabulary: additionally, crucial, delve, enhance, foster, landscape, pivotal,
   showcase, testament, underscore, vibrant.
8. Say "is" or "has", not "serves as", "stands as", "boasts", "features".
23. Cut filler. "In order to" becomes "to". Delete "it is important to note that".
26. No abstract metaphor nouns: substrate, wedge, vector, nexus, paradigm, ratchet, north
    star, flywheel, scaffolding. Use the concrete word. (See the technical terms under Scope.)
30. Cut adverbs or use a stronger verb. Give the number.
31. Use the plain word: "use", not "utilize" or "leverage".

## Sentences

3. No trailing "-ing" phrases that add no fact ("highlighting...", "ensuring...").
9. No "not just X, but Y". State the point.
10. Don't force ideas into threes.
11. One name per thing. Repeat it.
12. No "from X to Y" unless X and Y sit on a real scale.
27. Say what it does, not how it feels. Name the mechanism or the number. Cut a sentence that
    could appear unchanged in another project's docs.
28. One idea per sentence. Split a sentence the reader has to reread.
29. Active voice. Name the actor unless it is unknown or doesn't matter.
32. No metaphor, aphorism, personified code, or figurative verb where a literal phrase exists.
33. Write whole sentences with their articles and verbs. Spell out arrows and abbreviations.

## Formatting

13. No em dashes, en dashes, or hyphens used as dashes, and no parentheses in their place. Use
    a period or a comma. Ranges and minus signs are not dashes ("0.5–3 mm", "Z −9.5").
14. A colon goes before a list or an example, never mid-sentence as a connector.
15. Don't bold every proper noun or acronym.
16. No bold label and colon that restates its line ("**Performance:** Performance
    improved..."). A bold lead-in that ends in a period and adds new detail is fine.
17. Sentence case headings.
18. No decorative emojis.
19. Straight quotes in English and in code. German text uses German quotes („…").

## Tone

5. No vague attributions ("experts believe"). Name the source or delete.
20. No chatbot phrases ("I hope this helps!", "Let me know if...").
22. No praise or agreement openers. Respond directly.
24. One hedge at most: "may".
25. No generic conclusions. State specific plans or facts.

## German

The rules above apply to German text as well. In addition:

- G1. Keine KI-Vokabeln: spannend, essenziell, entscheidend (als Füllwort), nahtlos,
  ganzheitlich, maßgeschneidert, innovativ, eintauchen, Landschaft (bildlich), Reise
  (bildlich), revolutionär.
- G2. Kein „nicht nur …, sondern auch …". Die Aussage direkt machen.
- G3. Füllwörter streichen: „darüber hinaus", „im Zuge dessen", „es ist wichtig zu beachten,
  dass", „grundsätzlich", „letztendlich", „durchaus".
- G4. Verben statt Substantivierungen: „prüfen", nicht „die Durchführung einer Prüfung".
- G5. Aktiv statt Passiv, mit Handelndem: „Der Server prüft den Job", nicht „Der Job wird
  geprüft".
- G6. Keine Chatbot-Floskeln: „Gerne!", „Ich hoffe, das hilft", „Lass mich wissen, ob …",
  „Tolle Frage".
- G7. Ein deutsches Wort, wo es eins gibt; Fachbegriffe bleiben (Job, G-Code, Spoilboard heißt
  im Text „Opferplatte", wenn der Leser Deutsch spricht).
- G8. Kurze Sätze. Ein Gedanke pro Satz; Schachtelsätze teilen.

## Check before sending

1. Scan for the listed words and patterns.
2. Read each sentence: does it state a fact, a number or a step? If not, cut or rewrite it.
3. Check the formatting rules (dashes, headings, bold, emojis, quotes).
