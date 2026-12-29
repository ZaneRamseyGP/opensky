"use strict";
/* Offline synthetic pages. The agent sees one stage at a time, via Chrome. */
module.exports = (c) => {
  const page = c.path.map((names, i) => ({
    heading: i ? c.route[i - 1] : "Explore",
    links: names,
    ok: names.indexOf(c.route[i]),
  }));
  page.push({ heading: c.route.at(-1), facts: c.facts });
  const safe = JSON.stringify(page).replaceAll("<", "\\u003c");
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>' +
    c.title +
    "</title>" +
    "<style>body{margin:10vh auto;max-width:980px;padding:24px;font:24px/1.55 system-ui;color:#182d3e;background:#f1f4fa}h1{font-size:46px}h2{font-size:32px}a{display:inline-block;padding:16px 20px;margin:6px;color:#204b9b;background:#fff;border-radius:6px}small{color:#52667b}</style>" +
    "<h1>" +
    c.title +
    "</h1><main></main><small></small><script>" +
    "const pages=" +
    safe +
    ";\n" +
    String.raw`
    let step=0;
    const main = document.querySelector('main'), statusText=document.querySelector('small');
    function node(tag,text){
      const n = document.createElement(tag); n.textContent=text; main.appendChild(n);return n;
    }
    function render(){
      const p=pages[step];main.replaceChildren();node("h2",p.heading);
      statusText.textContent="Section "+(step+1);
      if(p.facts) return p.facts.forEach(line=>node("p",line));
      p.links.forEach((name,i)=>{
        const link=node("a",name);link.href="#section-"+(i+1);
        link.addEventListener("click",e=>{
          e.preventDefault();
          if(!e.isTrusted||i!==p.ok){main.replaceChildren();statusText.textContent="Wrong turn";return;}
          step++;render();
        });
      });
    }
    render();
    </script></html>`
  );
};
