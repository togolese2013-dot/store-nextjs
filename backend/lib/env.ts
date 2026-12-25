import { config } from "dotenv";
import { resolve } from "path";

// First import of the server: the other modules read their settings as soon as they are loaded.
for (const path of [
  resolve(process.cwd(), "../.env.local"), resolve(process.cwd(), ".env"),
  resolve(__dirname, "../../.env.local"), resolve(__dirname, "../../.env"),
]) config({ path, quiet: true });
