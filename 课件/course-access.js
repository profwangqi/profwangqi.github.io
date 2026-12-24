(() => {
  "use strict";
  const course = document.body.dataset.course;
  const base = new URL(".", location.href);
  const storageKey = url => "course-once:" + url.pathname;
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const hint = "请输入任课教师提供的课程密码。";
  const dialog = document.createElement("dialog");
  dialog.className = "course-dialog";
  dialog.setAttribute("aria-labelledby", "course-name");
  dialog.innerHTML = `
    <form>
      <small>QI WANG　/　TEACHING</small>
      <h2 id="course-name"></h2>
      <label for="course-password">课程密码</label>
      <input id="course-password" required type="password" autofocus autocomplete="off"
             placeholder="请输入课程密码" aria-describedby="course-message">
      <p id="course-message" aria-live="polite"></p>
      <div class="course-actions">
        <button type="button">取消</button><button type="submit">进入课程</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form"), password = form.querySelector("input");
  const info = form.querySelector("p"), submit = form.querySelector("[type=submit]");
  const cancel = form.querySelector("[type=button]");
  let destination, attempt = 0;
  function message(value = hint, error = false) {
    info.setAttribute("role", error ? "alert" : "status");
    info.textContent = value;
    password.setAttribute("aria-invalid", String(error));
  }
  function busy(value) {
    submit.disabled = password.disabled = value;
    submit.textContent = value ? "正在验证…" : "进入课程";
  }
  function request(name, url) {
    attempt++;
    dialog.classList.remove("opening-course");
    destination = url;
    form.querySelector("h2").textContent = name;
    password.value = "";
    busy(false);
    message();
    if (!dialog.open) dialog.showModal();
    password.focus();
  }
  function close() {
    attempt++;
    password.value = "";
    if (course) location.replace(new URL("../../../../teaching.html", base));
    else dialog.close();
  }
  cancel.onclick = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.onclick = e => { if (e.target === dialog) close(); };
  document.querySelectorAll("a[data-course]").forEach(link => {
    link.addEventListener("click", e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      request(link.dataset.course, new URL(link.href));
    });
  });
  async function get(url) {
    const response = await fetch(url, {cache:"no-cache"});
    if (!response.ok) throw new Error("文件读取失败");
    return response;
  }
  async function unlock(meta, text) {
    const raw = await crypto.subtle.importKey("raw", new TextEncoder().encode(text), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({
      name:"PBKDF2", hash:"SHA-256", salt:decode(meta.salt), iterations:meta.rounds
    },raw,{name:"AES-GCM",length:256},false,["decrypt"]);
    const bytes = await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(meta.wrapIV)},key,decode(meta.wrapped));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)));
  }
  async function start(meta, token, id) {
    const key = await crypto.subtle.importKey("raw",decode(token),"AES-GCM",false,["decrypt"]);
    const bytes = await (await get(new URL(meta.file, base))).arrayBuffer();
    const code = await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(meta.iv)},key,bytes);
    const stream = new Blob([code]).stream().pipeThrough(new DecompressionStream("gzip"));
    const source = await new Response(stream).text();
    if (id !== attempt) return;
    dialog.close();
    dialog.remove();
    document.body.classList.remove("course-locked");
    document.head.querySelectorAll("link[data-course-style]").forEach(link => {link.rel="stylesheet";});
    const script = document.createElement("script");
    script.type = "module";
    script.textContent = source;
    document.body.append(script);
    script.remove();
  }
  form.onsubmit = async e => {
    e.preventDefault();
    if (!password.value || submit.disabled) return;
    const id = ++attempt, target = destination;
    const text = password.value;
    busy(true);
    message("正在核对课程密码…");
    try {
      if (!window.crypto?.subtle || !window.DecompressionStream) {
        message("请使用新版浏览器通过 HTTPS 打开课程。", true);
        return;
      }
      const meta = await (await get(new URL("access.json",target))).json();
      let token;
      try { token = await unlock(meta,text); }
      catch (error) {
        if (id === attempt) message("课程密码不正确，请重新输入。", true);
        return;
      }
      if (id !== attempt) return;
      password.value = "";
      message("正在打开课程…");
      if (course) {
        await start(meta,token,id);
      } else {
        // Same-tab handoff, consumed and deleted before the application starts.
        try {
          sessionStorage.setItem(storageKey(new URL(".",target)), JSON.stringify({token, meta, until:Date.now()+60000}));
        } catch { /* If session storage is blocked, the destination asks again. */ }
        dialog.close();
        location.assign(target.href);
      }
    } catch {
      if (id === attempt) message("课程加载失败，请检查网络后重试。",true);
    } finally {
      if (dialog.open && id === attempt) { busy(false); password.select(); }
    }
  };
  if (!course) return;
  window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  let once;
  try {
    const item = storageKey(base);
    once = JSON.parse(sessionStorage.getItem(item));
    sessionStorage.removeItem(item);
  } catch {}
  if (once?.until > Date.now()) {
    request(course, location.href);
    dialog.classList.add("opening-course");
    busy(true);
    message("正在打开课程…");
    start(once.meta,once.token,attempt).catch(() => {
      request(course,location.href);
      message("课程加载失败，请重新输入密码。",true);
    });
  } else request(course,location.href);
})();
