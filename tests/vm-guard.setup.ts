// VM-ONLY TEST GUARD (root CLAUDE.md rule 13, AD-347).
//
// mu-sdk-js was the ONE repo in the workspace with no enforcement of rule 13 at all. The other
// four refuse pytest without MU_ON_VM=1 from their root conftest.py; this package's suite is
// vitest, so that guard could never apply to it and nothing replaced it. The 2026-10-02 Run
// phase reported "mu-sdk-js passes 176, 2 skipped" with no record of where it ran, which is
// exactly the ambiguity the guard removes.
//
// vitest resolves `globalSetup` once per run, before any test file is collected, so this is the
// vitest-shaped equivalent of pytest_cmdline_main: a refusal, not a skip.
//
// Sanctioned path:   infra/mu-vm/vm_test.sh mu-sdk-js       (exports MU_ON_VM=1)
// Deliberate local:  MU_ALLOW_LOCAL_RUNS=1 npm test         (and say why in your report)

export default function setup(): void {
  const hatches = ["MU_ON_VM", "CI", "MU_ALLOW_LOCAL_RUNS", "MU_ALLOW_LOCAL_TESTS"];
  if (hatches.some((name) => process.env[name])) return;
  throw new Error(
    [
      "",
      "REFUSED: suites run on the VM, not on this laptop (root CLAUDE.md rule 13).",
      "",
      "  ->  infra/mu-vm/vm_test.sh mu-sdk-js",
      "  ->  one file on the VM too: vm_test.sh mu-sdk-js tests/x.test.ts",
      "  ->  deliberate local run: MU_ALLOW_LOCAL_RUNS=1 (and say why)",
      "",
    ].join("\n"),
  );
}
