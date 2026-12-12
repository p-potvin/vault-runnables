//! runnables-spawn: the one piece that makes Stop reliable.
//!
//! `run`: the helper puts *itself* into a new named job object with KILL_ON_JOB_CLOSE, then starts the runnable's
//! program. Every process the program starts lands in the same job (children inherit it), so when the helper's job
//! handle closes, Windows kills the whole tree. The handle closes when the helper exits for any reason: the runner
//! kills it (Stop), the runner itself disappears (the helper watches its parent), or the program ends.
//! stdout / stderr are inherited, so the program writes straight into the runner's pipes. Exit code = the program's.
//!
//!     runnables-spawn run --job <name> --parent <pid> --cwd <dir> --program <exe> [--args <raw command-line tail>]
//!     runnables-spawn stats <job name>...      one JSON line: [{job, cpu_ms, procs, mem, peak_mem, pids}]
#![allow(clippy::missing_safety_doc)]

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::process::{exit, Command};
use std::ptr::null;

use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicAccountingInformation, JobObjectBasicProcessIdList,
    JobObjectExtendedLimitInformation, OpenJobObjectW, QueryInformationJobObject, SetInformationJobObject,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, WaitForSingleObject, INFINITE, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, PROCESS_VM_READ,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const JOB_OBJECT_QUERY: u32 = 0x0004;

fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned())
}

fn die(msg: &str) -> ! {
    eprintln!("runnables-spawn: {msg}");
    exit(125)
}

fn run(args: &[String]) -> ! {
    let job_name = arg(args, "--job").unwrap_or_else(|| die("--job is required"));
    let program = arg(args, "--program").unwrap_or_else(|| die("--program is required"));
    let cwd = arg(args, "--cwd");
    let raw = arg(args, "--args").unwrap_or_default();
    let parent: Option<u32> = arg(args, "--parent").and_then(|p| p.parse().ok());

    unsafe {
        let job = CreateJobObjectW(null(), wide(&job_name).as_ptr());
        if job.is_null() {
            die("CreateJobObjectW failed");
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as _,
                                   std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32) == 0 {
            die("SetInformationJobObject failed");
        }
        // the helper first: everything it starts from now on is born inside the job
        if AssignProcessToJobObject(job, GetCurrentProcess()) == 0 {
            // started from inside a job that forbids nesting (some shells and sandboxes): run anyway, say so.
            // Under Task Scheduler this does not happen. Stop then ends only the direct child.
            eprintln!("runnables-spawn: warning: could not create the job object (the runner runs inside a job that \
                       forbids nesting); Stop will end only the direct process, not its children");
        }
        // the job handle is deliberately never closed: it closes when this process ends, which kills the tree

        if let Some(ppid) = parent {
            std::thread::spawn(move || {
                let h: HANDLE = OpenProcess(PROCESS_SYNCHRONIZE, 0, ppid);
                if h.is_null() {
                    exit(124); // the runner is already gone
                }
                if WaitForSingleObject(h, INFINITE) == WAIT_OBJECT_0 {
                    exit(124); // the runner went away: take the tree with us
                }
            });
        }
    }

    let mut cmd = Command::new(&program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    if !raw.is_empty() {
        cmd.raw_arg(&raw);
    }
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let status = match cmd.status() {
        Ok(s) => s,
        Err(e) => die(&format!("could not start {program}: {e}")),
    };
    exit(status.code().unwrap_or(1))
}

fn stats(names: &[String]) -> ! {
    let mut out = Vec::new();
    for name in names {
        unsafe {
            let job = OpenJobObjectW(JOB_OBJECT_QUERY, 0, wide(name).as_ptr());
            if job.is_null() {
                out.push(format!("{{\"job\":{:?},\"gone\":true}}", name));
                continue;
            }
            let mut acct: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
            QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &mut acct as *mut _ as _,
                                      std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                                      std::ptr::null_mut());
            let mut ext: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            QueryInformationJobObject(job, JobObjectExtendedLimitInformation, &mut ext as *mut _ as _,
                                      std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                                      std::ptr::null_mut());
            // JOBOBJECT_BASIC_PROCESS_ID_LIST: two u32 counts then usize ids
            let mut buf = vec![0usize; 2 + 512];
            QueryInformationJobObject(job, JobObjectBasicProcessIdList, buf.as_mut_ptr() as _,
                                      (buf.len() * std::mem::size_of::<usize>()) as u32, std::ptr::null_mut());
            let listed = (buf[0] >> 32) as usize; // NumberOfProcessIdsInList is the high half on 64-bit
            let listed = listed.min(512);
            let mut mem: u64 = 0;
            let mut pids = Vec::new();
            for &pid in &buf[1..1 + listed] {
                pids.push(pid.to_string());
                let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, pid as u32);
                if !h.is_null() {
                    let mut pmc: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
                    pmc.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
                    if GetProcessMemoryInfo(h, &mut pmc, pmc.cb) != 0 {
                        mem += pmc.WorkingSetSize as u64;
                    }
                    CloseHandle(h);
                }
            }
            CloseHandle(job);
            let cpu_ms = (acct.TotalUserTime + acct.TotalKernelTime) / 10_000;
            out.push(format!(
                "{{\"job\":{:?},\"cpu_ms\":{},\"procs\":{},\"mem\":{},\"peak_mem\":{},\"pids\":[{}]}}",
                name, cpu_ms, acct.ActiveProcesses, mem, ext.PeakJobMemoryUsed, pids.join(",")
            ));
        }
    }
    println!("[{}]", out.join(","));
    exit(0)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("run") => run(&args[1..]),
        Some("stats") => stats(&args[1..]),
        _ => die("usage: runnables-spawn run --job <name> --parent <pid> --cwd <dir> --program <exe> [--args <raw>] | stats <job>..."),
    }
}

#[cfg(test)]
mod tests {
    use super::arg;

    fn v(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn arg_reads_the_value_after_its_name() {
        let a = v(&["--job", "vr-1", "--args", "/c exit 7", "--program", "cmd.exe"]);
        assert_eq!(arg(&a, "--job").as_deref(), Some("vr-1"));
        assert_eq!(arg(&a, "--args").as_deref(), Some("/c exit 7"));
        assert_eq!(arg(&a, "--program").as_deref(), Some("cmd.exe"));
        assert_eq!(arg(&a, "--cwd"), None);
        assert_eq!(arg(&v(&["--job"]), "--job"), None, "a name with no value is missing");
    }
}
