import {boot} from "/analysis/workbench.js";

boot().catch(error => {
  const notice = document.getElementById("analysis-notice");
  if (notice) notice.textContent = error.message;
  console.error(error);
});
