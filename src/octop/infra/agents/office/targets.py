"""Concrete projection targets of the office rules.

Three kinds of target exist:

``runner_global``
    A global rules file of a runner — the host ``~/.minimax/AGENTS.md`` of the
    mcode runner (the container cannot write the host file directly, so it
    goes over the same ssh connection the mcode ACP runner uses) and the
    ``/data/.codex/AGENTS.md`` of the codex runner inside the container.
``agent_workspace``
    The ``AGENTS.md`` of a built-in bot's workspace.
``project_agents_md``
    The ``AGENTS.md`` of a project inside a workspace directory.

All instance facts (host, user, port, key, workspace path mapping) are read
from the files the mcode ACP seed script wrote — ``/data/.octop/mcode-acp/``
by default. Nothing about the host is hard-coded here.
"""

from __future__ import annotations

import asyncio
import base64
import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop.infra.agents.office.rules import OfficeRuleService, ProjectionTarget
from octop.infra.db.repos.rule_specs import (
    SCOPE_OFFICE,
    SCOPE_WORKSPACE,
    TARGET_AGENT_WORKSPACE,
    TARGET_PROJECT_AGENTS_MD,
    TARGET_RUNNER_GLOBAL,
    RuleSpec,
)

#: Directory the mcode ACP seed script writes the instance facts to.
MCODE_ACP_DIR = "/data/.octop/mcode-acp"

#: Global rules file of the codex runner (``CODEX_HOME`` in the container).
CODEX_AGENTS_MD = "/data/.codex/AGENTS.md"

#: Global rules file of the mcode runner, relative to the host profile.
MCODE_PROFILE_AGENTS_MD = ".minimax/AGENTS.md"

_AGENTS_MD = "AGENTS.md"


class HostTargetError(RuntimeError):
    """The host target could not be read or written."""


@dataclass(frozen=True)
class HostSshConfig:
    """Instance facts of the host ssh connection (read from disk, never hard-coded)."""

    host: str
    user: str
    port: int
    key_path: Path
    known_hosts: Path
    workspace_container_root: str
    workspace_host_root: str

    @classmethod
    def load(cls, config_dir: Path) -> HostSshConfig:
        """Read the configuration the mcode ACP seed script wrote."""

        def read(name: str) -> str:
            path = config_dir / name
            if not path.is_file():
                raise HostTargetError(f"missing ssh config file: {path}")
            return path.read_text(encoding="utf-8").strip()

        port_raw = read("port")
        try:
            port = int(port_raw)
        except ValueError as exc:
            raise HostTargetError(f"invalid ssh port {port_raw!r}") from exc
        return cls(
            host=read("host"),
            user=read("user"),
            port=port,
            key_path=config_dir / "id_ed25519",
            known_hosts=config_dir / "known_hosts",
            workspace_container_root=read("workspace_container_root"),
            workspace_host_root=read("workspace_host_root"),
        )

    def map_to_container(self, host_path: str) -> str:
        """Map a host path to the container path (WS_HOST → WS_CONT).

        The mapping is the one the mcode ACP runner uses: the container sees
        ``/workspace/...`` where the host sees ``<drive>:\\workspace\\...``. The
        dashboard may hand over a path the host knows, so it has to be mapped
        back before the container can write it.
        """
        host_root = self.workspace_host_root.rstrip("/\\")
        if not host_root:
            return host_path
        normalized = host_path.replace("\\", "/")
        if normalized.lower() == host_root.lower():
            return self.workspace_container_root
        prefix = host_root + "/"
        if normalized.lower().startswith(prefix.lower()):
            relative = normalized[len(prefix) :]
            return f"{self.workspace_container_root.rstrip('/')}/{relative}"
        return host_path


def _powershell_encoded(script: str) -> str:
    """Encode a PowerShell script for ``powershell -EncodedCommand``."""
    return base64.b64encode(script.encode("utf-16-le")).decode("ascii")


class HostSshTarget:
    """A file on the host, reached through the mcode ACP ssh connection."""

    def __init__(
        self,
        config: HostSshConfig,
        *,
        profile_relative: str | None = None,
        host_path: str | None = None,
    ) -> None:
        self._config = config
        self._profile_relative = profile_relative
        self._host_path = host_path

    @property
    def label(self) -> str:
        """Human readable path of the target."""
        if self._profile_relative is not None:
            return f"~/{self._profile_relative}"
        return str(self._host_path)

    def _script_read(self) -> str:
        assert self._profile_relative is not None
        joined = self._profile_relative.replace("/", "\\")
        return (
            "$p = Join-Path $env:USERPROFILE '" + joined + "'\n"
            "if (Test-Path -LiteralPath $p) { "
            "[Console]::Out.Write([Convert]::ToBase64String("
            "[IO.File]::ReadAllBytes($p))) }"
        )

    def _script_write(self) -> str:
        assert self._profile_relative is not None
        joined = self._profile_relative.replace("/", "\\")
        parent = joined.rsplit("\\", 1)[0]
        return (
            "$d = Join-Path $env:USERPROFILE '" + parent + "'\n"
            "if (-not (Test-Path -LiteralPath $d)) { "
            "New-Item -ItemType Directory -Force -Path $d | Out-Null }\n"
            "$raw = [Console]::In.ReadToEnd()\n"
            "$bytes = [Convert]::FromBase64String($raw.Trim())\n"
            "[IO.File]::WriteAllBytes((Join-Path $d '" + joined.rsplit("\\", 1)[-1] + "'), $bytes)"
        )

    def _ssh_argv(self, script: str) -> list[str]:
        ssh = shutil.which("ssh") or "/usr/bin/ssh"
        return [
            ssh,
            "-T",
            "-i",
            str(self._config.key_path),
            "-p",
            str(self._config.port),
            "-o",
            "BatchMode=yes",
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "StrictHostKeyChecking=accept-new",
            "-o",
            f"UserKnownHostsFile={self._config.known_hosts}",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-o",
            "LogLevel=ERROR",
            f"{self._config.user}@{self._config.host}",
            "powershell",
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            _powershell_encoded(script),
        ]

    async def read(self) -> str | None:
        """Read the host file; ``None`` when it does not exist."""
        argv = self._ssh_argv(self._script_read())
        try:
            proc = await asyncio.to_thread(
                subprocess.run,
                argv,
                capture_output=True,
                check=False,
                timeout=60,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise HostTargetError(f"ssh read failed: {exc}") from exc
        if proc.returncode != 0:
            raise HostTargetError(
                f"ssh read failed (exit {proc.returncode}): "
                f"{proc.stderr.decode('utf-8', 'replace').strip()}"
            )
        raw = proc.stdout.decode("ascii", "ignore").strip()
        if not raw:
            return None
        try:
            return base64.b64decode(raw).decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            raise HostTargetError(f"cannot decode the host file: {exc}") from exc

    async def write(self, text: str) -> None:
        """Write the host file, creating the profile directory when needed."""
        argv = self._ssh_argv(self._script_write())
        payload = base64.b64encode(text.encode("utf-8")).decode("ascii")
        try:
            proc = await asyncio.to_thread(
                subprocess.run,
                argv,
                input=payload.encode("ascii"),
                capture_output=True,
                check=False,
                timeout=60,
            )
        except (OSError, subprocess.SubprocessError) as exc:
            raise HostTargetError(f"ssh write failed: {exc}") from exc
        if proc.returncode != 0:
            raise HostTargetError(
                f"ssh write failed (exit {proc.returncode}): "
                f"{proc.stderr.decode('utf-8', 'replace').strip()}"
            )


class LocalFileTarget:
    """A file on the local filesystem (the container side)."""

    def __init__(self, path: Path) -> None:
        self._path = path

    @property
    def path(self) -> Path:
        return self._path

    async def read(self) -> str | None:
        if not self._path.is_file():
            return None
        return await asyncio.to_thread(self._path.read_text, encoding="utf-8")

    async def write(self, text: str) -> None:
        def _write() -> None:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(text, encoding="utf-8")

        await asyncio.to_thread(_write)


class AgentWorkspaceTarget:
    """The ``AGENTS.md`` of an agent workspace (written through the harness)."""

    def __init__(self, workspace: Any, *, agent_id: str, path: str = _AGENTS_MD) -> None:
        self._workspace = workspace
        self._agent_id = agent_id
        self._path = path

    async def read(self) -> str | None:
        text = await self._workspace.aread_text(self._path)
        return str(text) if text is not None else None

    async def write(self, text: str) -> None:
        await self._workspace.aupload_bytes(self._path, text.encode("utf-8"))


def _codex_target() -> ProjectionTarget:
    path = Path(os.environ.get("OCTOP_OFFICE_CODEX_AGENTS_MD", CODEX_AGENTS_MD))
    target = LocalFileTarget(path)
    return ProjectionTarget(
        target_kind=TARGET_RUNNER_GLOBAL,
        target_id="codex",
        target_path=str(path),
        reader=target.read,
        writer=target.write,
    )


def _mcode_target(config_dir: Path) -> ProjectionTarget:
    """The host profile file of the mcode runner.

    The path is resolved on the host from the profile directory (``~``) — it
    is not derived from the login name.
    """
    config = HostSshConfig.load(config_dir)
    target = HostSshTarget(config, profile_relative=MCODE_PROFILE_AGENTS_MD)
    return ProjectionTarget(
        target_kind=TARGET_RUNNER_GLOBAL,
        target_id="mcode",
        target_path=target.label,
        reader=target.read,
        writer=target.write,
    )


def _agent_workspace_targets(server: Any) -> list[ProjectionTarget]:
    """The ``AGENTS.md`` of every built-in bot of this office."""
    targets: list[ProjectionTarget] = []
    registry = getattr(server.app_runtime, "agent_registry", None)
    if registry is None:
        return targets
    for row in registry.list_rows():
        agent_id = str(getattr(row, "agent_id", "") or "")
        if not agent_id:
            continue
        workspace = registry.workspace_for_agent(agent_id)
        if workspace is None:
            continue
        target = AgentWorkspaceTarget(workspace, agent_id=agent_id)
        targets.append(
            ProjectionTarget(
                target_kind=TARGET_AGENT_WORKSPACE,
                target_id=agent_id,
                target_path=f"{_AGENTS_MD}@{agent_id}",
                reader=target.read,
                writer=target.write,
            )
        )
    return targets


def _map_scope_key_to_container(scope_key: str) -> str | None:
    """Map a host path back to the container path (WS_HOST → WS_CONT).

    The dashboard may know a workspace by its host path; the container can
    only write the container path. The mapping comes from the same files the
    mcode ACP runner uses.
    """
    config_dir = Path(os.environ.get("OCTOP_OFFICE_MCODE_ACP_DIR", MCODE_ACP_DIR))
    try:
        config = HostSshConfig.load(config_dir)
    except HostTargetError:
        return None
    return config.map_to_container(scope_key)


def _workspace_roots(server: Any, scope_key: str) -> list[Path]:
    """Workspace directories a workspace-scope rule applies to.

    ``scope_key`` wins when it points at an existing directory. Otherwise the
    backend roots of the agents of this instance are used — those are the
    workspace directories the bots actually work in.
    """
    roots: list[Path] = []
    if scope_key:
        candidate = Path(scope_key)
        if candidate.is_dir():
            roots.append(candidate)
        else:
            mapped = _map_scope_key_to_container(scope_key)
            if mapped is not None:
                candidate = Path(mapped)
                if candidate.is_dir():
                    roots.append(candidate)
    if roots:
        return roots
    registry = getattr(server.app_runtime, "agent_registry", None)
    if registry is None:
        return roots
    for row in registry.list_rows():
        backend = _backend_spec(row)
        root_dir = str(backend.get("root_dir") or "") if backend else ""
        if not root_dir:
            continue
        candidate = Path(root_dir)
        if candidate.is_dir() and candidate not in roots:
            roots.append(candidate)
    return roots


def _backend_spec(row: Any) -> dict[str, Any]:
    from octop.infra.agents.settings.profile import parse_config_json  # noqa: PLC0415

    try:
        config = parse_config_json(getattr(row, "config_json", None))
    except Exception:  # noqa: BLE001 — a broken config must not break the projection
        return {}
    backend = config.get("backend") if isinstance(config, dict) else None
    return backend if isinstance(backend, dict) else {}


def _workspace_targets(server: Any, scope_key: str) -> list[ProjectionTarget]:
    """The project ``AGENTS.md`` files of a workspace directory."""
    targets: list[ProjectionTarget] = []
    for root in _workspace_roots(server, scope_key):
        candidates = [root, *sorted(p for p in root.iterdir() if p.is_dir())]
        for directory in candidates:
            agents_md = directory / _AGENTS_MD
            if not agents_md.is_file():
                continue
            target = LocalFileTarget(agents_md)
            targets.append(
                ProjectionTarget(
                    target_kind=TARGET_PROJECT_AGENTS_MD,
                    target_id=str(directory),
                    target_path=str(agents_md),
                    reader=target.read,
                    writer=target.write,
                )
            )
    return targets


def build_targets(server: Any, rule: RuleSpec) -> list[ProjectionTarget]:
    """Resolve the targets one rule is projected into."""
    if rule.scope == SCOPE_OFFICE:
        targets: list[ProjectionTarget] = []
        config_dir = Path(os.environ.get("OCTOP_OFFICE_MCODE_ACP_DIR", MCODE_ACP_DIR))
        try:
            targets.append(_mcode_target(config_dir))
        except HostTargetError:
            # The host connection is not configured on this instance: report the
            # failure instead of pretending the rule reached the host.
            targets.append(
                ProjectionTarget(
                    target_kind=TARGET_RUNNER_GLOBAL,
                    target_id="mcode",
                    target_path=f"~/{MCODE_PROFILE_AGENTS_MD}",
                    reader=_unavailable_reader(f"ssh config missing in {config_dir}"),
                    writer=_unavailable_writer(f"ssh config missing in {config_dir}"),
                )
            )
        targets.append(_codex_target())
        targets.extend(_agent_workspace_targets(server))
        return targets
    if rule.scope == SCOPE_WORKSPACE:
        return _workspace_targets(server, rule.scope_key)
    return []


def _unavailable_reader(reason: str) -> Any:
    async def _read() -> str | None:
        raise HostTargetError(reason)

    return _read


def _unavailable_writer(reason: str) -> Any:
    async def _write(_text: str) -> None:
        raise HostTargetError(reason)

    return _write


def build_office_rule_service(server: Any) -> OfficeRuleService:
    """Build the office rule service of a running server."""
    services = server.services
    return OfficeRuleService(
        repo=services.rule_spec_repo,
        audit=services.audit_repo,
        targets_provider=lambda rule: build_targets(server, rule),
    )
