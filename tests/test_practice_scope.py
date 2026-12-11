def test_chapter_counts_are_scoped_to_the_active_practice(client):
    data = client.get('/quiz/api/chapters?chapter_id=ch01').json
    assert len(data['chapters']) == 1
    assert data['chapters'][0]['code'] == 'ch01'
    assert data['chapters'][0]['question_count'] == 78
    assert {t['code']: t['question_count'] for t in data['types']} == {
        'single': 21, 'short_answer': 20, 'matching': 22, 'essay': 15,
    }
    for item in data['types']:
        questions = client.get('/quiz/api/chapters/ch01/questions', query_string={'type': item['code']}).json['questions']
        assert len(questions) == item['question_count']
    assert sum(t['question_count'] for t in client.get('/quiz/api/chapters').json['types']) == 832


def test_knowledge_counts_follow_both_chapter_and_knowledge_filter(client):
    data = client.get('/quiz/api/chapters?chapter_id=ch01&knowledge_id=ch01-k04').json
    assert data['chapters'][0]['question_count'] == 16
    for item in data['types']:
        questions = client.get('/quiz/api/chapters/ch01/questions', query_string={
            'type': item['code'], 'knowledge_id': 'ch01-k04',
        }).json['questions']
        assert len(questions) == item['question_count']
    assert client.get('/quiz/api/chapters?chapter_id=ch02&knowledge_id=ch01-k04').status_code == 400
    assert client.get('/quiz/api/chapters?chapter_id=unknown').status_code == 400
    empty = client.get('/quiz/api/chapters?chapter_id=ch00')
    assert empty.status_code == 200
    assert empty.json['chapters'] == []
    assert all(t['question_count'] == 0 for t in empty.json['types'])
