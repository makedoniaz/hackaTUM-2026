/* All editable content of the showcase lives here. Edit this file only; app.js renders it.
   Public page: no emails, phone numbers or private details. */
window.SITE = {
  project: {
    name: "Anchor",
    short: "Anchor",
    event: "hackaTUM 2026",
    repo: "https://github.com/makedoniaz/hackaTUM-2026",
  },

  // URL encoded in the QR code. Empty = the address of the page itself (correct once hosted).
  qrUrl: "",

  team: [
    // photo optional (square crop, e.g. 256x256); role is one short line under the name
    { name: "Jafar", photo: "assets/members/jafar.jpg", role: "Research Assistant at TUM · Machine Learning" },
    { name: "Timur", photo: "assets/members/timur.jpg", role: "M.Sc. student at TUM · Deep Learning" },
  ],

  // Logo carousel. h = display height in px (balances logos with different proportions). contacted: true = we have reached out; false = next on our list.
  // Logos are the official files from each organisation's website, shown in white (CSS) on transparent
  // backgrounds. Listing is not an endorsement.
  orgs: [
    { name: "Alzheimer Gesellschaft München e.V.", logo: "assets/logos/agm-muenchen.svg", h: 84, url: "https://www.agm-online.de/", contacted: true },
    { name: "Alzheimer Gesellschaft Landkreis München e.V.", logo: "assets/logos/aglm.png", h: 54, url: "https://aglm.de/", contacted: true },
    { name: "aufschwungalt", logo: "assets/logos/aufschwungalt.svg", h: 42, url: "https://aufschwungalt.de/", contacted: true },
    { name: "Deutsche Alzheimer Gesellschaft e.V.", logo: "assets/logos/dalzg.svg", h: 46, url: "https://www.deutsche-alzheimer.de/", contacted: false },
    { name: "DZNE", logo: "assets/logos/dzne.svg", h: 62, url: "https://www.dzne.de/", contacted: false },
    { name: "digiDEM Bayern", logo: "assets/logos/digidem-bayern.png", h: 66, url: "https://digidem-bayern.de/", contacted: false },
    { name: "Alzheimer Nederland", logo: "assets/logos/alzheimer-nederland.svg", h: 50, url: "https://www.alzheimer-nederland.nl/", contacted: false },
    { name: "Alzheimer Europe", logo: "assets/logos/alzheimer-europe.png", h: 54, url: "https://www.alzheimer-europe.org/", contacted: false },
  ],
};
