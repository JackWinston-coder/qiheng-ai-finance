"""SDK 冒烟示例：走一遍 M2 主线的最小闭环。

跑法：QIHENG_API_KEY=qh_live_xxx python demo.py
"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from qiheng import QihengClient, QihengError, to_yuan

key = os.environ.get("QIHENG_API_KEY")
if not key:
    sys.exit("请先设置 QIHENG_API_KEY（在 ERP 开发者中心创建）")

qh = QihengClient(api_key=key, base_url=os.environ.get("QIHENG_BASE_URL", "http://localhost:8081"))

try:
    me = qh.me()
    print(f"\n密钥「{me['name']}」已授权：{', '.join(me['scopes'])}\n")

    claims = list(qh.expense_claims.iterate(status="PENDING"))
    total = sum(c["totalFen"] for c in claims)
    print(f"待审池 {len(claims)} 单，合计 ¥{to_yuan(total)}")

    d = qh.expense_claims.get(claims[0]["id"])
    print(f"\n{d['claimNo']}　{d['employeeName']}（{d['jobLevel']}）　{d['title']}")
    for l in d["lines"]:
        print(f"  行{l['lineNo']} {l['expenseType']:<16} ¥{l['amount']:>10}　{l['description']}")
        if l.get("invoice"):
            print(f"        票据 {l['invoice']['invoiceCode']}/{l['invoice']['invoiceNo']}　抬头「{l['invoice']['buyer']['name']}」")

    ap = qh.approvals.for_claim(d["id"])
    print(f"\n审批记录 {len(ap['data'])} 条：")
    for a in ap["data"]:
        print(f"  [{a['action']}] {a['approverName']}" + (f"：{a['comment']}" if a.get("comment") else ""))
    if any(a["action"] == "SPECIAL_APPROVE" for a in ap["data"]):
        print("  ⚠ 本单持有事前特批，超标不应判为违规")

    r = qh.expense_claims.review(d["id"], result="FLAG",
        reasons=["SDK 示例：此处应填入你的判定理由"], confidence=0.5)
    print(f"\n回写成功：{r['note']}")
    print(f"单据状态仍为 {r['claimStatus']}\n")
except QihengError as e:
    print(f"\n✗ [{e.code}] {e.message}")
    if e.missing_scope:
        print(f"  缺少权限：{e.missing_scope}　请到开发者中心补充授权")
    sys.exit(1)
