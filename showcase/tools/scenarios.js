// Scenarios for call-mock.html: open call-mock.html?s=<id> (default "maria").
// photo: 1920x1080 crop in this folder. face: box from InsightFace buffalo_sc on that crop (normalised).
// All people and facts are fictional. Photos: Shixart1985, CC BY 2.0, via Wikimedia Commons (see README).
window.SCENARIOS = {
  maria: {
    photo: "call-photo.jpg", face: { x: 0.4552, y: 0.2025, w: 0.1435, h: 0.3521 },
    time: "15:42", meeting: "Family call",
    name: "Maria", relationship: "Your sister", lastSpoken: "2 days ago",
    facts: [
      ["Just back from Lake Garda with her grandchildren", "lake garda"],
      ["Her dog Bruno turned 10 last week", "bruno"],
    ],
  },
  thomas: {
    photo: "call-photo-thomas.jpg", face: { x: 0.4547, y: 0.2165, w: 0.2033, h: 0.496 },
    time: "11:05", meeting: "Family call",
    name: "Thomas", relationship: "Your brother", lastSpoken: "last Sunday",
    facts: [
      ["Retired from the post office in June", "retired"],
      ["Restoring your father's old bicycle", "bicycle"],
    ],
  },
  elena: {
    photo: "call-photo-elena.jpg", face: { x: 0.5666, y: 0.1988, w: 0.1006, h: 0.2626 },
    time: "18:20", meeting: "Family call",
    name: "Elena", relationship: "Your daughter", lastSpoken: "5 days ago",
    facts: [
      ["Started a new job at the city library", "library"],
      ["Her son Felix starts school in September", "felix"],
    ],
  },
  georg: {
    photo: "call-photo-georg.jpg", face: { x: 0.4165, y: 0.2146, w: 0.1188, h: 0.2788 },
    time: "10:12", meeting: "Video call",
    name: "Georg", relationship: "Your neighbour", lastSpoken: "3 weeks ago",
    facts: [
      ["Took in a stray kitten and named her Mimi", "kitten"],
      ["You used to play cards together on Thursdays", "cards"],
    ],
  },
  sofia: {
    photo: "call-photo-sofia.jpg", face: { x: 0.5884, y: 0.1404, w: 0.1295, h: 0.3368 },
    time: "09:30", meeting: "Care check-in",
    name: "Sofia", relationship: "Your home nurse", lastSpoken: "on Monday",
    facts: [
      ["Visiting Thursday at 10:00 for your check-up", "thursday"],
      ["Grew up in Lisbon and loves fado music", "lisbon"],
    ],
  },
  lukas: {
    photo: "call-photo-lukas.jpg", face: { x: 0.3487, y: 0.2207, w: 0.1724, h: 0.4644 },
    time: "16:48", meeting: "Family call",
    name: "Lukas", relationship: "Your grandson", lastSpoken: "2 weeks ago",
    facts: [
      ["Just passed his engineering exams", "exams"],
      ["Coming to visit on Sunday with Anna", "sunday"],
    ],
  },
  // App-name card for the end of the slide animation (widget.html only; no photo).
  anchor: {
    name: "Anchor", relationship: "Cognitive Memory Engine",
    avatar: "data:image/svg+xml," + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52" fill="none" stroke="#fff" stroke-width="2.6" ' +
      'stroke-linecap="round" stroke-linejoin="round"><circle cx="26" cy="14.5" r="3.5"/><path d="M26 18v21"/>' +
      '<path d="M19.5 24h13"/><path d="M14 30c0 6 5.4 9 12 9s12-3 12-9"/><path d="M11 31.5l3-2.5 3 2.5M35 31.5l3-2.5 3 2.5"/></svg>'),
  },
};
