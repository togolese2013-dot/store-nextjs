/** Day and time in Lomé, identical on the server and in the browser. */
export function moment(value: string) {
  const date = new Date(value), timeZone = "Africa/Lome";
  const iso  = (d: Date) => d.toISOString().slice(0, 10); // Lomé is on UTC all year
  const jour = iso(date) === iso(new Date()) ? "Aujourd'hui"
    : iso(date) === iso(new Date(Date.now() - 864e5)) ? "Hier"
    : date.toLocaleDateString("fr-FR", { timeZone });
  return { jour, heure: date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone }) };
}
