/** Rasterize only viewer-owned drawing elements. No imported markup is executed. */
export async function exportImage(element:HTMLElement, name:string) {
  const out=document.createElement("canvas");
  const rect=element.getBoundingClientRect();
  const scale=Math.min(2,4096/Math.max(rect.width,rect.height));
  out.width=Math.ceil(rect.width*scale); out.height=Math.ceil(rect.height*scale);
  const g=out.getContext("2d")!;
  g.scale(scale,scale);
  g.fillStyle=getComputedStyle(element).backgroundColor;
  g.fillRect(0,0,rect.width,rect.height);
  g.fillStyle="#17416a";g.font="bold 13px system-ui";g.fillText(name,10,18);
  const source=element.querySelector("canvas,svg");
  if(source) {
    const box=source.getBoundingClientRect();
    let drawable:HTMLImageElement|HTMLCanvasElement;
    if(source instanceof HTMLCanvasElement) drawable=source;
    else {
      const svg=source.cloneNode(true) as SVGSVGElement;
      svg.setAttribute("width",String(box.width*scale));svg.setAttribute("height",String(box.height*scale));
      const img=new Image();
      img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await img.decode();drawable=img;
    }
    g.drawImage(drawable,box.left-rect.left,box.top-rect.top,box.width,box.height);
  }
  for(const item of element.querySelectorAll<HTMLElement>("td,th,.value-bar span,.value-bar b,.value-bar i,.value-xy span")) {
    const r=item.getBoundingClientRect(), style=getComputedStyle(item);
    if(item.tagName==="I"){
      g.fillStyle=style.backgroundColor;g.fillRect(r.left-rect.left,r.top-rect.top,r.width,r.height);
    } else {
      g.fillStyle=style.color;g.font="12px system-ui";g.fillText(item.innerText,r.left-rect.left+2,r.top-rect.top+r.height/2+4,r.width);
    }
  }
  const link=document.createElement("a");
  link.download=name+".png";link.href=out.toDataURL("image/png");link.click();
}
