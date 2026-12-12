//! The helper end to end (Windows only): the program's exit code comes back, and ending the helper ends the whole
//! tree it started (the reason the helper exists: Task Scheduler's Stop left the children running).
#![cfg(windows)]

use std::process::{Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

const EXE: &str = env!("CARGO_BIN_EXE_runnables-spawn");

fn job_name(tag: &str) -> String {
    format!("vault-runnables-test-{}-{}", tag, std::process::id())
}

fn stats(job: &str) -> String {
    let out = Command::new(EXE).args(["stats", job]).output().expect("stats runs");
    assert!(out.status.success(), "stats exits 0");
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// The "procs" count from one stats line, None when the job is gone.
fn procs(job: &str) -> Option<u32> {
    let s = stats(job);
    if s.contains("\"gone\":true") {
        return None;
    }
    let at = s.find("\"procs\":").expect("procs in the stats line") + "\"procs\":".len();
    Some(s[at..].chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap())
}

#[test]
fn passes_the_programs_exit_code_through() {
    let status = Command::new(EXE)
        .args(["run", "--job", &job_name("exit"), "--program", "cmd.exe", "--args", "/d /c exit 7"])
        .status()
        .expect("the helper starts");
    assert_eq!(status.code(), Some(7));
}

#[test]
fn a_missing_program_is_its_own_exit_code() {
    let out = Command::new(EXE).args(["run", "--job", &job_name("usage")]).output().unwrap();
    assert_eq!(out.status.code(), Some(125));
    assert!(String::from_utf8_lossy(&out.stderr).contains("--program is required"));
}

#[test]
fn ending_the_helper_ends_the_whole_tree() {
    let job = job_name("tree");
    // helper -> cmd -> ping: a grandchild that would outlive a plain kill of the direct child
    let mut helper = Command::new(EXE)
        .args(["run", "--job", &job, "--program", "cmd.exe", "--args", "/d /c ping -n 60 127.0.0.1 >nul"])
        .stderr(Stdio::piped())
        .spawn()
        .expect("the helper starts");

    let deadline = Instant::now() + Duration::from_secs(15);
    let mut seen = None;
    while Instant::now() < deadline {
        seen = procs(&job);
        if seen.unwrap_or(0) >= 3 {
            break;
        }
        sleep(Duration::from_millis(200));
    }
    assert!(seen.unwrap_or(0) >= 3, "helper, cmd and ping are all in the job (saw {seen:?}: {})", stats(&job));

    helper.kill().expect("the helper can be ended");
    helper.wait().unwrap();

    // the job closes with the helper's handle, and Windows ends every process left in it
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        if procs(&job).unwrap_or(0) == 0 {
            return;
        }
        sleep(Duration::from_millis(200));
    }
    panic!("the tree outlived the helper: {}", stats(&job));
}
