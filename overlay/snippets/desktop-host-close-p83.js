  {
    officialShellOnly: true,
    id: 83,
    name: "DESKTOP_HOST_CLOSE_SETTLES_STARTUP",
    layer: "代码",
    layer_en: "Code",
    desc: "Host 退出时结束启动等待 / settle desktop startup when the Host exits",
    file: "desktop-shell",
    surfaces: ["desktop"],
    skipIfMarked: true,
    replacements: [
      {
        // Match exactly one original, #83-only, or #83 + #84 close handler.
        pattern: desktopHostClosePattern(),
        replace:
          "\t\tthis.exitPromise = new Promise((resolve) => {" + "\n" +
          "\t\t\tchild.once(\"close\", (code, signal) => {" + "\n" +
          "\t\t\t\t// [dsh-purge] settle Host startup on close" + "\n" +
          "\t\t\t\tconst suffix = this.stderr.trim() === \"\" ? \"\" : `: ${this.stderr.trim()}`;" + "\n" +
          "\t\t\t\tconst reason = signal ? `terminated by ${signal}` : code === null || code === 0 ? \"stopped\" : `exited with ${String(code)}`;" + "\n" +
          "\t\t\t\ttry {" + "\n" +
          "\t\t\t\t\t/* [dsh-purge] code=0 的正常退出不报错：只有真非 0 或信号才 fail。\n" +
          "\t\t\t\t\t   上游 1.7.28 把 fail 提成无条件，宿主自己 exit(0) 且不走 stop() 会误弹失败框。 */" + "\n" +
          "\t\t\t\t\tif (code !== 0 || signal) this.fail(new Error(`dsh desktop host ${reason}${suffix}`));" + "\n" +
          "\t\t\t\t} finally {" + "\n" +
          "\t\t\t\t\tresolve();" + "\n" +
          "\t\t\t\t}" + "\n" +
          "\t\t\t});" + "\n" +
          "\t\t});",
        expect: 1,
      },
      {
        pattern:
          "\t\t\telse if (message.type === \"ready\") this.readyResolve({" + "\n" +
          "\t\t\t\turl: message.url," + "\n" +
          "\t\t\t\tinjections: message.injections" + "\n" +
          "\t\t\t});",
        replace:
          "\t\t\telse if (message.type === \"ready\") {" + "\n" +
          "\t\t\t\t// [dsh-purge] ignore Host ready during shutdown" + "\n" +
          "\t\t\t\tif (!this.stopping && this.child === child) this.readyResolve({" + "\n" +
          "\t\t\t\t\turl: message.url," + "\n" +
          "\t\t\t\t\tinjections: message.injections" + "\n" +
          "\t\t\t\t});" + "\n" +
          "\t\t\t}",
        expect: 1,
      },
    ],
    markers: ["[dsh-purge] settle Host startup on close", "[dsh-purge] ignore Host ready during shutdown"],
    forbid: ["[dsh-purge] signal kill", "[dsh-purge] close no-fail v2"],
  },
