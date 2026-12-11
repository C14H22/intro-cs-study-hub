"""Two-level chapter groups; knowledge-point IDs remain in the content."""
GROUPS = {
    "ch00": [("算法与实现", [1]), ("抽象与系统", [2]), ("计算与社会", [3])],
    "ch01": [("位与主存", [1]), ("逻辑验错", [2, 7]), ("数值表示", [3, 4, 5]), ("编码与压缩", [6])],
    "ch02": [("机器组成", [1, 3]), ("指令与运算", [2, 4]), ("程序控制", [5]), ("处理效率", [6])],
    "ch03": [("系统基础", [1, 5]), ("进程协作", [2, 3]), ("存储管理", [4]), ("系统安全", [6])],
    "ch04": [("网络基础", [1, 4]), ("寻址与传输", [2, 3]), ("网络应用", [5]), ("安全与密码", [6])],
    "ch05": [("表达与控制", [1, 5]), ("常用算法", [2]), ("递归分析", [3]), ("正确性分析", [4])],
    "ch06": [("语言基础", [1, 4]), ("范式与推理", [3, 6, 7]), ("执行机制", [2]), ("过程与组织", [5])],
    "ch07": [("需求与建模", [1, 4]), ("过程与权属", [2, 7]), ("模块与复用", [5, 6]), ("质量与维护", [3])],
    "ch08": [("线性结构", [1]), ("树与抽象", [2, 3]), ("连续存储", [4]), ("链接与寻址", [5])],
    "ch09": [("模型与结构", [1, 4]), ("操作与完整性", [2, 3]), ("分析与发现", [5]), ("文件与索引", [6])],
    "ch10": [("几何与建模", [1, 4]), ("成像与可见性", [2, 3]), ("光照与材质", [5]), ("动画与运动", [6])],
    "ch11": [("搜索与推理", [1, 5]), ("学习与网络", [2, 3]), ("智能与感知", [4]), ("语言与语义", [6])],
    "ch12": [("监督学习", [1]), ("强化学习", [2]), ("价值与策略", [3])],
    "tb12": [("计算模型", [1, 2]), ("判定与复杂度", [3, 4]), ("问题分类", [5]), ("公钥密码", [6])],
}

DATA_STORAGE_HINTS = {
    "位与主存": "位 · 字节 · 主存",
    "逻辑验错": "布尔运算 · 奇偶校验",
    "数值表示": "二进制 · 补码 · 浮点数",
    "编码与压缩": "信息编码 · 数据压缩",
}


def build_mindmap(chapter):
    points = {p['id']: p for p in chapter['points']}
    definitions = GROUPS.get(chapter['id'], [('知识结构', list(range(1, len(points) + 1)))])
    hints = DATA_STORAGE_HINTS if chapter['id'] == 'ch01' else {}
    groups, represented = [], set()
    for index, (title, numbers) in enumerate(definitions):
        ids = [f"{chapter['id']}-k{n:02}" for n in numbers if f"{chapter['id']}-k{n:02}" in points]
        if ids:
            groups.append({
                'key': f'group-{chapter["id"]}-{index}',
                'title': title,
                'point_ids': ids,
                'hint': hints.get(title),
            })
            represented.update(ids)
    missing = [p for p in points if p not in represented]
    if missing:
        groups.append({'key': f'group-{chapter["id"]}-other', 'title': '其他知识', 'point_ids': missing})
    return {'title': chapter['title'], 'groups': groups}
