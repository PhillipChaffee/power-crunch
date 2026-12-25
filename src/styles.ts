/** The styles of the dashboard. They apply inside its shadow root only. */
export const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.overlay {
  position: fixed; inset: 0; z-index: 2147483647; overflow-y: auto; padding: 24px clamp(16px, 4vw, 56px) 48px;
  background: #0b0b0d; color: #f1f1f1;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
h1 { margin: 0 auto 0 0; font-size: 22px; font-weight: 700; color: #ff640a; }
button {
  font: inherit; font-weight: 600; color: #f1f1f1; background: #23252b; border: 1px solid #4a4e58;
  border-radius: 4px; padding: 8px 14px; cursor: pointer;
}
button:hover, button:focus-visible { border-color: #ff640a; color: #ff640a; outline: none; }
a { color: #ff9a57; }
.rating { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; font-size: 13px; color: #dadada; }
.stars { position: relative; display: inline-block; color: #3a3a42; letter-spacing: 1px; }
.stars .lit { position: absolute; inset: 0 auto 0 0; overflow: hidden; white-space: nowrap; color: #ffb400; }
.settings {
  display: flex; align-items: center; gap: 10px 22px; flex-wrap: wrap; margin: 0 0 12px; padding: 10px 12px;
  background: #141519; border-radius: 6px;
}
.group, .picker { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.label { color: #a0a0a0; }
.combo { position: relative; }
.combo input {
  font: inherit; color: #f1f1f1; background: #23252b; border: 1px solid #4a4e58; border-radius: 4px;
  padding: 7px 10px; width: 250px;
}
.combo input:focus { border-color: #ff640a; outline: none; }
.combo input:disabled { color: #a0a0a0; }
.list {
  position: absolute; left: 0; top: 100%; z-index: 1; width: 272px; max-height: 300px; overflow-y: auto;
  margin-top: 4px; padding: 4px 0; background: #23252b; border: 1px solid #4a4e58; border-radius: 4px;
  box-shadow: 0 6px 18px #000a;
}
[role=option] { padding: 6px 10px; cursor: pointer; }
[aria-selected=true] { background: #3a3d46; }
.heading { padding: 8px 10px 2px; font-size: 11.5px; letter-spacing: .04em; text-transform: uppercase; color: #a0a0a0; }
.none { padding: 6px 10px; color: #a0a0a0; }
.toggle { display: flex; align-items: center; gap: 6px; color: #a0a0a0; cursor: pointer; }
.status, .progress, .notice, .summary { margin: 0 0 10px; }
.status { color: #ffd166; }
.progress { color: #2abdbb; }
.notice { font-size: 16px; padding: 16px; background: #141519; border-left: 3px solid #ff640a; }
.summary { color: #dadada; }
.banner {
  display: flex; align-items: center; gap: 14px; margin: 0 0 10px; padding: 12px;
  background: #141519; border-left: 3px solid #ff640a; border-radius: 6px;
}
.banner .poster { flex-basis: 56px; width: 56px; height: 84px; }
.banner p { margin: 2px 0 0; color: #a0a0a0; font-size: 12.5px; }
.banner .more { margin: 0; font-size: 18px; font-weight: 700; color: #ffffff; }
.banner button { margin-left: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; margin-top: 20px; }
.card { display: flex; gap: 12px; padding: 12px; background: #141519; border-radius: 6px; min-width: 0; }
.poster { flex: 0 0 96px; width: 96px; height: 144px; object-fit: cover; border-radius: 4px; background: #23252b; }
.body { min-width: 0; flex: 1; }
.title { display: block; font-size: 15px; font-weight: 700; color: #ffffff; text-decoration: none; }
.title:hover, .title:focus-visible { color: #ff640a; }
.meta, .reason { margin: 4px 0 0; color: #a0a0a0; font-size: 12.5px; }
.reason { color: #dadada; }
.seed { font: inherit; color: #ff9a57; text-decoration: underline; background: none; border: 0; padding: 0; }
.seed:disabled { color: inherit; text-decoration: none; cursor: default; }
.score { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #a0a0a0; }
.bar { flex: 1; height: 6px; background: #23252b; border-radius: 3px; overflow: hidden; }
.fill { height: 100%; background: #ff640a; }
[hidden] { display: none; }
`;
