import base64,json,urllib.request
image = base64.b64encode(open('sample.png','rb').read()).decode()
data = {'model':'qwen3-vl-2b-instruct','messages':[{'role':'user','content':[
{'type':'image_url','image_url':{'url':'data:image/png;base64,'+image}},
{'type':'text','text':'Which two colors are visible, from left to right? Give only the two color names.'}]}], 'max_tokens':24,'temperature':0}
req = urllib.request.Request('http://127.0.0.1:8086/v1/chat/completions',data=json.dumps(data).encode(),headers={'Content-Type':'application/json'})
response = json.load(urllib.request.urlopen(req,timeout=90))
print(json.dumps(response))
text=response['choices'][0]['message']['content'].lower()
assert 'blue' in text and 'red' in text and text.index('blue')<text.index('red')
