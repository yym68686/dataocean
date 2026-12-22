import { useState } from "react";
import { RefreshCw, Trash2, UsersRound } from "lucide-react";
import { apiClient } from "../api/client";
import type { AuthUser } from "../domain/types";
import { dateLabel } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useResource, useWorkspace } from "../lib/workspace";
import { Avatar, Busy, Confirm, Empty, Heading, IconButton, Pagination, SearchField, Select } from "../ui/common";
import "../styles/workspace.css";

export default function AdminUsersPage() {
  const { user, notify } = useWorkspace();
  const { l, te, intlLocale } = useI18n();
  const resource = useResource(apiClient.listAdminUsers);
  const [term, search] = useState("");
  const [role, choose] = useState("");
  const [picked, pick] = useState<AuthUser>();
  const [page, setPage] = useState(0);
  const users = resource.value?.users ?? [];
  const admins = users.filter((u) => u.role === "admin").length;
  const filtered = users.filter(
    (item) =>
      (!role || role === item.role) &&
      [item.name, item.email].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
  );
  const size = 15;
  const active = Math.min(page, Math.max(0, Math.ceil(filtered.length / size) - 1));
  return (
    <>
      <Heading
        title={l("用户管理", "Workspace users")}
        detail={
          resource.value && (
            <>
              {users.length} {l("位用户", users.length === 1 ? "user" : "users")} · {admins}{" "}
              {l("位管理员", admins === 1 ? "admin" : "admins")}
            </>
          )
        }
        actions={
          <button className="btn" onClick={resource.reload} disabled={resource.loading}>
            <RefreshCw />
            {l("刷新列表", "Refresh users")}
          </button>
        }
      />
      <div className="filters">
        <SearchField
          placeholder={l("搜索姓名或邮箱", "Search by name or email")}
          value={term}
          change={(s) => {
            search(s);
            setPage(0);
          }}
        />
        <Select
          label={l("角色", "Role")}
          value={role}
          change={(s) => {
            choose(s);
            setPage(0);
          }}
          items={["", "admin", "member"].map((value) => ({
            value,
            label: value ? te("role", value) : l("全部角色", "All roles"),
          }))}
        />
      </div>
      <section className="card users-list">
        {resource.error ? (
          <Empty note={resource.error} retry={resource.reload} />
        ) : !resource.value ? (
          <Busy />
        ) : !filtered.length ? (
          <Empty icon={UsersRound} title={l("未找到用户", "No users found")} />
        ) : (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{l("用户", "User")}</th>
                    <th>{l("角色", "Role")}</th>
                    <th>{l("API 权限", "API access")}</th>
                    <th>{l("注册时间", "Joined")}</th>
                    <th className="num">{l("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(active * size, (active + 1) * size).map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="row">
                          <Avatar name={item.name} />
                          <div>
                            <strong>{item.name}</strong>
                            <small>{item.email}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={item.role === "admin" ? "badge green" : "badge"}>
                          {te("role", item.role)}
                        </span>
                      </td>
                      <td data-label="API">{te("scope", item.apiKeyScope)}</td>
                      <td>{dateLabel(item.createdAt, intlLocale)}</td>
                      <td className="num">
                        {item.id === user.id ? (
                          <span className="muted">{l("你", "You")}</span>
                        ) : (
                          <IconButton
                            label={l("删除用户", "Delete user") + " " + item.name}
                            className="danger"
                            onClick={() => pick(item)}
                          >
                            <Trash2 />
                          </IconButton>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination count={filtered.length} page={active} size={size} onPage={setPage} />
          </>
        )}
      </section>
      {picked && (
        <Confirm
          title={l("永久删除用户？", "Permanently delete user?")}
          close={() => pick(undefined)}
          action={async () => {
            await apiClient.deleteAdminUser(picked.id);
            resource.reload();
            notify(l("已删除用户", "User deleted"));
          }}
        >
          <strong>
            {picked.name} · {picked.email}
          </strong>
          <br />
          {l("该用户将失去访问权限，此操作无法撤销。", "This user will lose access. This action cannot be undone.")}
        </Confirm>
      )}
    </>
  );
}
