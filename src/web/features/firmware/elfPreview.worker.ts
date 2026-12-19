import {inspectObjects} from "./elf";

self.onmessage = (event:MessageEvent<ArrayBuffer>) => {
  try { self.postMessage(inspectObjects(event.data)); }
  catch (error) { self.postMessage({error:String(error)}); }
};
