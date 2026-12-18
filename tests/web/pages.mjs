/** Open the analysis page. The workbench lands on Var Viewer. */

export async function openAnalysisPage(page) {
  await page.getByText("正在连接本地服务").waitFor({state: "detached", timeout: 15000});
  await page.getByRole("tab", {name: "分析", exact: true}).click();
}
