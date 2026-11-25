// Check-in popup: one tap per row; the last answer sends all three. Main decides what they mean.
const answers = {};
const rows = [...document.querySelectorAll(".row")];

for (const row of rows) {
  for (const b of row.querySelectorAll("button")) {
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => {
      row.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      answers[row.dataset.q] = b.dataset.a;
      if (rows.every((r) => answers[r.dataset.q])) setTimeout(() => vt.checkinDone(answers), 250);   // let the last tap show
    });
  }
}
document.getElementById("skip").addEventListener("click", () => vt.checkinDone(null));
