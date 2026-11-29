"use strict";
// Mock memory database for the showcase graph (T-57). All people and facts are fictional; the family
// matches showcase/tools/scenarios.js. Same shape as the backend's GET /api/profiles and GET /api/graph.
// No photos on purpose: nodes show initials. Dates are relative to "now" so "last spoke" stays sensible.
(function () {
  const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString();
  let n = 0;
  // [display_text, category, keywords, source?]
  const facts = (who, list) => list.map(([display_text, category, trigger_keywords, source]) => ({
    id: `f-${who}-${++n}`,
    display_text,
    category,
    trigger_keywords,
    source: source || "caregiver",
    created_at: daysAgo(3 + (n % 9) * 4),
    photo_id: null,
  }));
  const person = (id, name, relationship, extra, factList) => ({
    id: `p-${id}`,
    name,
    relationship,
    is_self: false,
    photos: [],
    birthday: null,
    last_spoken: null,
    conversation_starters: [],
    ...extra,
    facts: facts(id, factList),
  });

  window.MOCK_PROFILES = [
    person("helga", "Helga", "You", { is_self: true, birthday: "1946-04-12" }, [
      ["Honeymoon at Lake Garda in 1968", "family", ["lake garda", "honeymoon"]],
      ["Bakes plum cake every Sunday", "hobby", ["plum cake", "sunday"]],
      ["Taught at the village school for 30 years", "work", ["teacher", "school"]],
    ]),
    person("maria", "Maria", "Your sister", {
      last_spoken: daysAgo(2), birthday: "08-21",
      conversation_starters: ["How was Lake Garda with the grandchildren?", "How is Bruno doing?"],
    }, [
      ["Just back from Lake Garda with her grandchildren", "location", ["lake garda", "grandchildren"]],
      ["Her dog Bruno turned 10 last week", "pet", ["bruno", "dog"], "post_call"],
    ]),
    person("thomas", "Thomas", "Your brother", {
      last_spoken: daysAgo(6),
      conversation_starters: ["How is the bicycle coming along?"],
    }, [
      ["Retired from the post office in June", "work", ["retired", "post office"]],
      ["Restoring your father's old bicycle", "hobby", ["bicycle", "father"]],
    ]),
    person("elena", "Elena", "Your daughter", {
      last_spoken: daysAgo(5), birthday: "1972-09-03",
      conversation_starters: ["How is the new job at the library?", "Is Felix ready for school?"],
    }, [
      ["Started a new job at the city library", "work", ["library", "job"]],
      ["Her son Felix starts school in September", "family", ["felix", "school"]],
    ]),
    person("felix", "Felix", "Elena's son", {
      last_spoken: daysAgo(12),
      conversation_starters: ["Shall we bake plum cake together?"],
    }, [
      ["Can't wait for his first day of school", "family", ["school", "felix"]],
      ["Wants to learn your plum cake recipe", "hobby", ["plum cake", "baking"], "post_call"],
    ]),
    person("lukas", "Lukas", "Your grandson", {
      last_spoken: daysAgo(14),
      conversation_starters: ["Congratulations on the exams!", "Are you coming on Sunday?"],
    }, [
      ["Just passed his engineering exams", "work", ["exams", "engineering"], "post_call"],
      ["Coming to visit on Sunday with Anna", "family", ["sunday", "anna", "visit"]],
    ]),
    person("anna", "Anna", "Lukas's girlfriend", {
      last_spoken: daysAgo(40),
      conversation_starters: ["Will you play the guitar for us?"],
    }, [
      ["Studies medicine in Munich", "work", ["munich", "medicine"]],
      ["Bringing her guitar on Sunday", "hobby", ["sunday", "guitar"]],
    ]),
    person("georg", "Georg", "Your neighbour", {
      last_spoken: daysAgo(21),
      conversation_starters: ["How is Mimi settling in?", "Cards on Thursday?"],
    }, [
      ["Took in a stray kitten and named her Mimi", "pet", ["kitten", "mimi"]],
      ["You used to play cards together on Thursdays", "hobby", ["cards", "thursday"]],
    ]),
    person("sofia", "Sofia", "Your home nurse", {
      last_spoken: daysAgo(3),
      conversation_starters: ["What is your favourite fado song?"],
    }, [
      ["Visiting Thursday at 10:00 for your check-up", "general", ["thursday", "check-up"]],
      ["Grew up in Lisbon and loves fado music", "location", ["lisbon", "fado"]],
    ]),
  ];

  // Extra person-to-person links (GET /api/graph shape); tree links come from the relationship text.
  window.MOCK_GRAPH = {
    edges: [{ from: "p-thomas", to: "p-georg", label: "Old friends" }],
  };
})();
