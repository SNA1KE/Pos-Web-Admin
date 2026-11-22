import { hashPin } from "./src/auth/password";
const h = await hashPin("2468");
console.log("HASH=" + h);
