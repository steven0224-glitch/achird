from fastapi import HTTPException


def validate(items):
    if not isinstance(items, list) or len(items) > 1000:
        raise HTTPException(400, '북마크는 최대 1000개입니다')
    seen = set()
    for m in items:
        if not isinstance(m, dict) or not isinstance(m.get('id'), str) or not 1 <= len(m['id']) <= 64 or m['id'] in seen:
            raise HTTPException(400, '잘못된 북마크 id')
        seen.add(m['id'])
        if type(m.get('page')) is not int or not 1 <= m['page'] <= 100000:
            raise HTTPException(400, '잘못된 쪽 번호')
        if m.get('kind') not in ('다시 읽기', '이해 안 됨', '실험에 참고'):
            raise HTTPException(400, '잘못된 북마크 종류')
        if not isinstance(m.get('text'), str) or len(m['text']) > 4000 or type(m.get('resolved')) is not bool:
            raise HTTPException(400, '질문은 4000자 이내로 입력하세요')
    return items
